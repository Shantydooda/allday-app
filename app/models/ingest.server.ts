/**
 * Ingestion: the single path from raw Shopify payloads (webhook or backfill)
 * into the event stream and the persons table.
 *
 * Doctrine (build spec §2):
 * - Events are append-only, raw payload preserved.
 * - Every event carries a dedupe key: shop + resource + updated_at.
 *   Shopify webhook retries and webhook/backfill overlap collapse to one row.
 * - Person upserts are derived from events, keyed by Shopify customer id
 *   first, email second (guest checkouts have no customer id).
 */
import prisma from "../db.server";
import type { Person, Workspace } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { recordRedemptions } from "../services/referral.server";

export async function ensureWorkspace(shopDomain: string): Promise<Workspace> {
  return prisma.workspace.upsert({
    where: { shopDomain },
    update: { uninstalledAt: null },
    create: { shopDomain },
  });
}

export function buildDedupeKey(args: {
  shopDomain: string;
  resourceType: string;
  resourceId: string;
  resourceUpdatedAt: string | null | undefined;
}): string {
  const { shopDomain, resourceType, resourceId, resourceUpdatedAt } = args;
  return `${shopDomain}:${resourceType}:${resourceId}:${resourceUpdatedAt ?? "unknown"}`;
}

export interface RecordEventArgs {
  workspaceId: string;
  shopDomain: string;
  topic: string;
  resourceType: "order" | "customer" | "shop" | "redemption";
  resourceId: string;
  resourceUpdatedAt: string | null | undefined;
  payload: unknown;
  personId?: string | null;
}

/**
 * Append one event. Returns the created event, or null when the dedupe key
 * already exists (retry / backfill overlap) — callers treat null as "already
 * ingested, nothing to do".
 */
export async function recordEvent(args: RecordEventArgs) {
  const dedupeKey = buildDedupeKey(args);
  try {
    return await prisma.event.create({
      data: {
        workspaceId: args.workspaceId,
        shopDomain: args.shopDomain,
        topic: args.topic,
        resourceType: args.resourceType,
        resourceId: args.resourceId,
        dedupeKey,
        payload: args.payload as Prisma.InputJsonValue,
        personId: args.personId ?? null,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return null; // duplicate delivery — already ingested
    }
    throw error;
  }
}

export interface CustomerFacts {
  shopifyCustomerId?: string | null;
  email?: string | null;
  phone?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  ordersCount?: number | null;
  totalSpent?: string | number | null;
  currency?: string | null;
  seenAt?: string | null; // ISO timestamp of the source record
}

/**
 * Upsert a person from customer facts. Lookup order: shopifyCustomerId,
 * then email. Never downgrades known fields to null.
 */
export async function upsertPerson(
  workspaceId: string,
  facts: CustomerFacts,
  _retried = false,
): Promise<Person | null> {
  const customerId = facts.shopifyCustomerId ?? null;
  const email = facts.email?.toLowerCase() ?? null;
  if (!customerId && !email) return null; // nothing to key on

  let existing: Person | null = null;
  if (customerId) {
    existing = await prisma.person.findUnique({
      where: {
        workspaceId_shopifyCustomerId: {
          workspaceId,
          shopifyCustomerId: customerId,
        },
      },
    });
  }
  if (!existing && email) {
    existing = await prisma.person.findFirst({
      where: { workspaceId, email },
    });
  }

  const seenAt = facts.seenAt ? new Date(facts.seenAt) : new Date();
  const totalSpent =
    facts.totalSpent !== null && facts.totalSpent !== undefined
      ? new Prisma.Decimal(facts.totalSpent)
      : undefined;

  if (!existing) {
    try {
      return await prisma.person.create({
        data: {
          workspaceId,
          shopifyCustomerId: customerId,
          email,
          phone: facts.phone ?? null,
          firstName: facts.firstName ?? null,
          lastName: facts.lastName ?? null,
          ordersCount: facts.ordersCount ?? 0,
          ...(totalSpent !== undefined ? { totalSpent } : {}),
          currency: facts.currency ?? null,
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
        },
      });
    } catch (error) {
      // Concurrent webhook created this person first — retry as an update.
      if (
        !_retried &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return upsertPerson(workspaceId, facts, true);
      }
      throw error;
    }
  }

  // A redacted person stays redacted: never re-populate PII (stats may update).
  const redacted = existing.redactedAt !== null;

  return prisma.person.update({
    where: { id: existing.id },
    data: {
      // Attach the customer id if we first met this person via email
      ...(customerId && !existing.shopifyCustomerId
        ? { shopifyCustomerId: customerId }
        : {}),
      ...(email && !redacted ? { email } : {}),
      ...(facts.phone && !redacted ? { phone: facts.phone } : {}),
      ...(facts.firstName && !redacted ? { firstName: facts.firstName } : {}),
      ...(facts.lastName && !redacted ? { lastName: facts.lastName } : {}),
      ...(facts.ordersCount !== null && facts.ordersCount !== undefined
        ? { ordersCount: facts.ordersCount }
        : {}),
      ...(totalSpent !== undefined ? { totalSpent } : {}),
      ...(facts.currency ? { currency: facts.currency } : {}),
      ...(seenAt > existing.lastSeenAt ? { lastSeenAt: seenAt } : {}),
      ...(seenAt < existing.firstSeenAt ? { firstSeenAt: seenAt } : {}),
    },
  });
}

/** Extract customer facts from a REST-shaped order webhook payload. */
export function customerFactsFromOrderPayload(order: any): CustomerFacts {
  const c = order?.customer;
  return {
    shopifyCustomerId: c?.id != null ? String(c.id) : null,
    email: c?.email ?? order?.email ?? order?.contact_email ?? null,
    phone: c?.phone ?? order?.phone ?? null,
    firstName: c?.first_name ?? order?.billing_address?.first_name ?? null,
    lastName: c?.last_name ?? order?.billing_address?.last_name ?? null,
    currency: order?.currency ?? null,
    seenAt: order?.created_at ?? null,
  };
}

/**
 * Ingest one order payload (webhook or backfill): append event, upsert
 * person, link the event to the person. Recomputes ordersCount/totalSpent
 * from the person's distinct order events so retries stay idempotent.
 */
export async function ingestOrder(args: {
  workspaceId: string;
  shopDomain: string;
  topic: string; // orders/create | orders/updated | backfill/order
  order: any; // REST-shaped payload
}) {
  const { workspaceId, shopDomain, topic, order } = args;
  const resourceId = String(order.id);

  const person = await upsertPerson(
    workspaceId,
    customerFactsFromOrderPayload(order),
  );

  const event = await recordEvent({
    workspaceId,
    shopDomain,
    topic,
    resourceType: "order",
    resourceId,
    resourceUpdatedAt: order.updated_at ?? order.created_at ?? null,
    payload: order,
    personId: person?.id ?? null,
  });

  if (person) await recomputeOrderStats(workspaceId, person.id);

  // Attribution (referrals spec): if this order redeemed one of our codes,
  // write a referral/redemption event linked to the referrer. Idempotent
  // via its own dedupe key; never allowed to fail the ingest.
  try {
    await recordRedemptions({
      workspaceId,
      shopDomain,
      order,
      redeemerPersonId: person?.id ?? null,
    });
  } catch (error) {
    console.error(`Redemption matching failed for order ${resourceId}`, error);
  }

  return { event, person };
}

/** Ingest one customer payload (backfill or future customers/* webhooks). */
export async function ingestCustomer(args: {
  workspaceId: string;
  shopDomain: string;
  topic: string; // backfill/customer | customers/update ...
  customer: any; // REST-shaped payload
}) {
  const { workspaceId, shopDomain, topic, customer } = args;
  const resourceId = String(customer.id);

  const person = await upsertPerson(workspaceId, {
    shopifyCustomerId: resourceId,
    email: customer.email ?? null,
    phone: customer.phone ?? null,
    firstName: customer.first_name ?? null,
    lastName: customer.last_name ?? null,
    ordersCount:
      customer.orders_count != null ? Number(customer.orders_count) : null,
    totalSpent: customer.total_spent ?? null,
    currency: customer.currency ?? null,
    seenAt: customer.created_at ?? null,
  });

  const event = await recordEvent({
    workspaceId,
    shopDomain,
    topic,
    resourceType: "customer",
    resourceId,
    resourceUpdatedAt: customer.updated_at ?? customer.created_at ?? null,
    payload: customer,
    personId: person?.id ?? null,
  });

  return { event, person };
}

/**
 * Recompute ordersCount/totalSpent from distinct order events (idempotent).
 * Never downgrades: the customer record seeds lifetime stats that reach
 * beyond the 60-day order window `read_orders` exposes, so event-derived
 * figures only win when they are larger.
 */
async function recomputeOrderStats(workspaceId: string, personId: string) {
  const orderEvents = await prisma.event.findMany({
    where: { workspaceId, personId, resourceType: "order" },
    select: { resourceId: true, payload: true },
    orderBy: { receivedAt: "asc" },
  });

  // Latest event per order id wins (orders/updated supersedes orders/create)
  const byOrder = new Map<string, any>();
  for (const e of orderEvents) byOrder.set(e.resourceId, e.payload);

  let total = new Prisma.Decimal(0);
  for (const payload of byOrder.values()) {
    const p = payload as any;
    const amount = p?.current_total_price ?? p?.total_price ?? "0";
    try {
      total = total.add(new Prisma.Decimal(String(amount)));
    } catch {
      // unparseable amount — skip rather than poison the stat
    }
  }

  const person = await prisma.person.findUnique({ where: { id: personId } });
  if (!person) return;

  await prisma.person.update({
    where: { id: personId },
    data: {
      ordersCount: Math.max(byOrder.size, person.ordersCount),
      totalSpent: total.gt(person.totalSpent) ? total : person.totalSpent,
    },
  });
}
