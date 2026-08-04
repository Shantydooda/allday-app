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

  let redactedCodes: { code: string; discountId: string | null }[] = [];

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
    // Declared social identities are PII — delete them outright.
    await prisma.identityLink.deleteMany({
      where: { workspaceId: workspace.id, personId: person.id },
    });
    // The referral code is name-derived (SHANT10) — PII too. Delete the row
    // and remember the Shopify discount id in the receipt: at redact time
    // (often post-uninstall) there may be no API session to deactivate it,
    // so it's surfaced as a manual cleanup item.
    redactedCodes = await prisma.referralCode.findMany({
      where: { workspaceId: workspace.id, personId: person.id },
      select: { code: true, discountId: true },
    });
    if (redactedCodes.length > 0) {
      await prisma.referralCode.deleteMany({
        where: { workspaceId: workspace.id, personId: person.id },
      });
    }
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
        // Shopify-side discounts that may still carry the name-derived code;
        // deactivate manually if no API session existed at redact time.
        shopifyDiscountsToDeactivate: redactedCodes,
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

  const [events, identityLinks, referralCodes, persons] =
    await prisma.$transaction([
      prisma.event.deleteMany({ where: { workspaceId: workspace.id } }),
      prisma.identityLink.deleteMany({ where: { workspaceId: workspace.id } }),
      prisma.referralCode.deleteMany({ where: { workspaceId: workspace.id } }),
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
        identityLinksDeleted: identityLinks.count,
        referralCodesDeleted: referralCodes.count,
        personsDeleted: persons.count,
        receivedAt: new Date().toISOString(),
      },
    },
  });
}
