/**
 * Thank-you page support: resolve the just-purchased order to a person,
 * ingesting the order on demand if the orders/create webhook hasn't landed
 * yet (the thank-you page renders seconds after purchase — usually a race).
 */
import prisma from "../db.server";
import type { Person } from "@prisma/client";
import { ingestOrder } from "../models/ingest.server";

type GraphqlFn = (query: string, options?: any) => Promise<Response>;

const ORDER_QUERY = `#graphql
  query AlldayThankYouOrder($id: ID!) {
    order(id: $id) {
      legacyResourceId
      name
      email
      createdAt
      updatedAt
      currencyCode
      currentTotalPriceSet { shopMoney { amount } }
      discountCodes
      customer {
        legacyResourceId
        email
        firstName
        lastName
      }
    }
  }
`;

/** Accepts a gid (gid://shopify/Order/123) or a bare numeric id. */
export function parseOrderId(raw: unknown): string | null {
  const s = String(raw ?? "");
  const match = s.match(/(\d{5,})\s*$/);
  return match ? match[1] : null;
}

export interface ResolvedOrder {
  person: Person | null;
  orderCreatedAt: Date | null;
  customerId: string | null; // Shopify numeric customer id, if any
}

export async function ensureOrderPerson(args: {
  workspaceId: string;
  shopDomain: string;
  orderId: string; // numeric string
  graphql: GraphqlFn;
}): Promise<ResolvedOrder> {
  const { workspaceId, shopDomain, orderId, graphql } = args;

  // Fast path: webhook or backfill already ingested this order.
  const event = await prisma.event.findFirst({
    where: { workspaceId, resourceType: "order", resourceId: orderId },
    orderBy: { receivedAt: "desc" },
    select: { personId: true, payload: true },
  });
  if (event?.personId) {
    const payload = event.payload as any;
    const person = await prisma.person.findUnique({
      where: { id: event.personId },
    });
    return {
      person,
      orderCreatedAt: payload?.created_at ? new Date(payload.created_at) : null,
      customerId:
        payload?.customer?.id != null ? String(payload.customer.id) : null,
    };
  }

  // Slow path: fetch the order and run it through the standard ingestion.
  const response = await graphql(ORDER_QUERY, {
    variables: { id: `gid://shopify/Order/${orderId}` },
  });
  const body = await response.json();
  const node = body?.data?.order;
  if (!node) return { person: null, orderCreatedAt: null, customerId: null };

  const order = {
    id: node.legacyResourceId,
    name: node.name,
    email: node.email ?? null,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    currency: node.currencyCode ?? null,
    current_total_price: node.currentTotalPriceSet?.shopMoney?.amount ?? null,
    discount_codes: Array.isArray(node.discountCodes)
      ? node.discountCodes.map((code: string) => ({ code }))
      : [],
    customer: node.customer
      ? {
          id: node.customer.legacyResourceId,
          email: node.customer.email ?? null,
          first_name: node.customer.firstName ?? null,
          last_name: node.customer.lastName ?? null,
        }
      : null,
  };

  const { person } = await ingestOrder({
    workspaceId,
    shopDomain,
    topic: "thankyou/order",
    order,
  });
  return {
    person,
    orderCreatedAt: order.created_at ? new Date(order.created_at) : null,
    customerId: order.customer?.id != null ? String(order.customer.id) : null,
  };
}

/**
 * Guard for app-proxy requests (defense against order-id enumeration):
 * the thank-you card only ever renders minutes after purchase, so reject
 * stale orders; and when Shopify tells us who is logged in, the order
 * must belong to them.
 */
export function orderAccessAllowed(args: {
  resolved: ResolvedOrder;
  loggedInCustomerId: string | null; // from ?logged_in_customer_id=
  maxAgeMs?: number;
}): boolean {
  const { resolved, loggedInCustomerId } = args;
  const maxAgeMs = args.maxAgeMs ?? 24 * 60 * 60 * 1000;

  if (!resolved.orderCreatedAt) return false;
  if (Date.now() - resolved.orderCreatedAt.getTime() > maxAgeMs) return false;

  if (
    loggedInCustomerId &&
    resolved.customerId &&
    loggedInCustomerId !== resolved.customerId
  ) {
    return false;
  }
  return true;
}
