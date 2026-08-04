/**
 * GDPR compliance trio (build spec §2): these handlers are the
 * consent-receipt/deletion model made real, not paperwork.
 *
 * - customers/data_request → receipt logged; merchant fulfils out-of-band.
 * - customers/redact       → person PII nulled, their event payloads scrubbed,
 *                            immutable receipt appended (ids only, no PII).
 * - shop/redact            → all events + persons for the shop removed,
 *                            final receipt appended.
 */
import prisma from "../db.server";
import { ensureWorkspace } from "./ingest.server";

export async function handleCustomersDataRequest(
  shopDomain: string,
  payload: any,
) {
  const workspace = await ensureWorkspace(shopDomain);
  const customerId =
    payload?.customer?.id != null ? String(payload.customer.id) : null;

  const person = customerId
    ? await prisma.person.findUnique({
        where: {
          workspaceId_shopifyCustomerId: {
            workspaceId: workspace.id,
            shopifyCustomerId: customerId,
          },
        },
      })
    : null;

  await prisma.consentReceipt.create({
    data: {
      workspaceId: workspace.id,
      personId: person?.id ?? null,
      action: "customers_data_request",
      scopes: ["data_access"],
      evidence: {
        shopDomain,
        shopifyCustomerId: customerId,
        dataRequestId: payload?.data_request?.id ?? null,
        ordersRequested: payload?.orders_requested ?? [],
        receivedAt: new Date().toISOString(),
      },
    },
  });
}

export async function handleCustomersRedact(shopDomain: string, payload: any) {
  const workspace = await ensureWorkspace(shopDomain);
  const customerId =
    payload?.customer?.id != null ? String(payload.customer.id) : null;
  const email = payload?.customer?.email?.toLowerCase() ?? null;

  let person = customerId
    ? await prisma.person.findUnique({
        where: {
          workspaceId_shopifyCustomerId: {
            workspaceId: workspace.id,
            shopifyCustomerId: customerId,
          },
        },
      })
    : null;
  if (!person && email) {
    person = await prisma.person.findFirst({
      where: { workspaceId: workspace.id, email },
    });
  }

  if (person) {
    // Null the PII, keep the row (attribution stats survive, identity does not)
    await prisma.person.update({
      where: { id: person.id },
      data: {
        email: null,
        phone: null,
        firstName: null,
        lastName: null,
        redactedAt: new Date(),
      },
    });
    // Scrub raw payloads of this person's events. The stream stays append-only
    // for business writes; redaction is the sanctioned exception.
    await prisma.event.updateMany({
      where: { workspaceId: workspace.id, personId: person.id },
      data: { payload: { redacted: true } },
    });
  }

  await prisma.consentReceipt.create({
    data: {
      workspaceId: workspace.id,
      personId: person?.id ?? null,
      action: "customers_redact",
      scopes: ["erasure"],
      evidence: {
        shopDomain,
        shopifyCustomerId: customerId,
        personFound: Boolean(person),
        receivedAt: new Date().toISOString(),
      },
    },
  });
}

export async function handleShopRedact(shopDomain: string) {
  const workspace = await prisma.workspace.findUnique({
    where: { shopDomain },
  });
  if (!workspace) return;

  const [events, persons] = await prisma.$transaction([
    prisma.event.deleteMany({ where: { workspaceId: workspace.id } }),
    prisma.person.deleteMany({ where: { workspaceId: workspace.id } }),
  ]);

  await prisma.consentReceipt.create({
    data: {
      workspaceId: workspace.id,
      action: "shop_redact",
      scopes: ["erasure"],
      evidence: {
        shopDomain,
        eventsDeleted: events.count,
        personsDeleted: persons.count,
        receivedAt: new Date().toISOString(),
      },
    },
  });
}
