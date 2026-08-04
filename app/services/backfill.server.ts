/**
 * Backfill on install (build spec §2): page historical customers + orders
 * into the event stream so the records table is full on day one.
 *
 * Idempotent + resumable by construction — every event carries the dedupe
 * key, so re-running a backfill (or racing a webhook) never duplicates.
 *
 * Note: with plain `read_orders`, Shopify only exposes the last 60 days of
 * orders; older history needs the `read_all_orders` approval. Customers
 * backfill still seeds the full person base (orders_count / total_spent
 * come from the customer record).
 */
import prisma from "../db.server";
import {
  ensureWorkspace,
  ingestCustomer,
  ingestOrder,
} from "../models/ingest.server";

// Loose on purpose: admin.graphql's params are codegen-generic; we only rely
// on (query, {variables}) → Response.
type GraphqlFn = (query: string, options?: any) => Promise<Response>;

const CUSTOMERS_QUERY = `#graphql
  query BackfillCustomers($cursor: String) {
    customers(first: 100, after: $cursor, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        legacyResourceId
        email
        firstName
        lastName
        phone
        numberOfOrders
        amountSpent { amount currencyCode }
        createdAt
        updatedAt
      }
    }
  }
`;

const ORDERS_QUERY = `#graphql
  query BackfillOrders($cursor: String) {
    orders(first: 50, after: $cursor, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        legacyResourceId
        name
        email
        createdAt
        updatedAt
        currencyCode
        currentTotalPriceSet { shopMoney { amount } }
        customer {
          legacyResourceId
          email
          firstName
          lastName
        }
      }
    }
  }
`;

/** Map a GraphQL customer node to the REST-ish shape ingestCustomer expects. */
function customerNodeToPayload(node: any) {
  return {
    id: node.legacyResourceId,
    email: node.email ?? null,
    phone: node.phone ?? null,
    first_name: node.firstName ?? null,
    last_name: node.lastName ?? null,
    orders_count: node.numberOfOrders != null ? Number(node.numberOfOrders) : null,
    total_spent: node.amountSpent?.amount ?? null,
    currency: node.amountSpent?.currencyCode ?? null,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
  };
}

/** Map a GraphQL order node to the REST-ish shape ingestOrder expects. */
function orderNodeToPayload(node: any) {
  return {
    id: node.legacyResourceId,
    name: node.name,
    email: node.email ?? null,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    currency: node.currencyCode ?? null,
    current_total_price: node.currentTotalPriceSet?.shopMoney?.amount ?? null,
    customer: node.customer
      ? {
          id: node.customer.legacyResourceId,
          email: node.customer.email ?? null,
          first_name: node.customer.firstName ?? null,
          last_name: node.customer.lastName ?? null,
        }
      : null,
  };
}

async function pageThrough(
  graphql: GraphqlFn,
  query: string,
  extract: (data: any) => { nodes: any[]; pageInfo: any },
  onNode: (node: any) => Promise<void>,
) {
  let cursor: string | null = null;
  let pages = 0;
  const MAX_PAGES = 200; // safety valve: 10–20k records is plenty for v1

  do {
    const response = await graphql(query, { variables: { cursor } });
    const body = await response.json();
    if (body.errors?.length) {
      throw new Error(`Backfill query failed: ${JSON.stringify(body.errors)}`);
    }
    const { nodes, pageInfo } = extract(body.data);
    for (const node of nodes) await onNode(node);
    cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    pages += 1;
  } while (cursor && pages < MAX_PAGES);
}

/**
 * Run the full backfill for a shop. Safe to call repeatedly; a run that is
 * already in progress is skipped.
 */
export async function runBackfill(shopDomain: string, graphql: GraphqlFn) {
  const workspace = await ensureWorkspace(shopDomain);

  // A `running` status older than 30 min is a crashed/killed run, not a live
  // one — proceed (re-running is safe: dedupe keys make ingestion idempotent).
  const STALE_MS = 30 * 60 * 1000;
  const isStale =
    workspace.backfillStartedAt != null &&
    Date.now() - workspace.backfillStartedAt.getTime() > STALE_MS;

  if (workspace.backfillStatus === "running" && !isStale) {
    console.log(`Backfill already running for ${shopDomain}, skipping`);
    return;
  }

  await prisma.workspace.update({
    where: { id: workspace.id },
    data: {
      backfillStatus: "running",
      backfillStartedAt: new Date(),
      backfillError: null,
    },
  });

  try {
    // Customers first: seeds the person base with lifetime stats,
    // so order events attach to already-known persons.
    await pageThrough(
      graphql,
      CUSTOMERS_QUERY,
      (data) => data.customers,
      async (node) => {
        await ingestCustomer({
          workspaceId: workspace.id,
          shopDomain,
          topic: "backfill/customer",
          customer: customerNodeToPayload(node),
        });
      },
    );

    await pageThrough(
      graphql,
      ORDERS_QUERY,
      (data) => data.orders,
      async (node) => {
        await ingestOrder({
          workspaceId: workspace.id,
          shopDomain,
          topic: "backfill/order",
          order: orderNodeToPayload(node),
        });
      },
    );

    await prisma.workspace.update({
      where: { id: workspace.id },
      data: { backfillStatus: "completed", backfillCompletedAt: new Date() },
    });
    console.log(`Backfill completed for ${shopDomain}`);
  } catch (error) {
    console.error(`Backfill failed for ${shopDomain}`, error);
    await prisma.workspace.update({
      where: { id: workspace.id },
      data: {
        backfillStatus: "failed",
        backfillError: error instanceof Error ? error.message : String(error),
      },
    });
  }
}
