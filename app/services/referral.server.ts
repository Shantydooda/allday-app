/**
 * Referral code issuance — the earned lane's gift (build spec §4).
 *
 * Codes are real Shopify discount codes created via the Admin API, so
 * redemption arrives deterministically in orders webhooks — no pixel,
 * no cookie, no consent ambiguity. One code per person per workspace,
 * idempotent: calling this twice returns the same code.
 *
 * The discount's shape (percentage / fixed amount / free shipping + value)
 * is merchant-configured on the workspace (app settings page).
 */
import prisma from "../db.server";
import type { Person, ReferralCode, Workspace } from "@prisma/client";
import { Prisma } from "@prisma/client";

type GraphqlFn = (query: string, options?: any) => Promise<Response>;

const BASIC_DISCOUNT_MUTATION = `#graphql
  mutation AlldayCreateBasicDiscount($discount: DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount: $discount) {
      codeDiscountNode { id }
      userErrors { field message code }
    }
  }
`;

const FREE_SHIPPING_MUTATION = `#graphql
  mutation AlldayCreateFreeShippingDiscount($discount: DiscountCodeFreeShippingInput!) {
    discountCodeFreeShippingCreate(freeShippingCodeDiscount: $discount) {
      codeDiscountNode { id }
      userErrors { field message code }
    }
  }
`;

/** SHANT10-style code: name stem + 2 digits. Deterministic-ish, collision-retried. */
function generateCode(person: Person, attempt: number): string {
  const stem = (person.firstName ?? person.email?.split("@")[0] ?? "ALLDAY")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 10);
  const base = stem.length >= 3 ? stem : "ALLDAY";
  if (attempt < 2) {
    // stable 2-digit suffix from the person id (pretty codes first)
    let hash = 0;
    for (const ch of person.id) hash = (hash * 31 + ch.charCodeAt(0)) % 100;
    const suffix = String((hash + attempt * 37) % 100).padStart(2, "0");
    return `${base}${suffix}`;
  }
  // later attempts widen the space: 4 random digits (shared stems like
  // "ALLDAY" would exhaust 2 digits fast)
  const suffix = String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  return `${base}${suffix}`;
}

async function createShopifyDiscount(
  graphql: GraphqlFn,
  workspace: Workspace,
  code: string,
): Promise<string | null> {
  const title = `allday referral · ${code}`;
  const startsAt = new Date().toISOString();

  let query: string;
  let variables: Record<string, unknown>;

  if (workspace.referralDiscountType === "free_shipping") {
    query = FREE_SHIPPING_MUTATION;
    variables = {
      discount: {
        title,
        code,
        startsAt,
        appliesOncePerCustomer: true,
        customerSelection: { all: true },
        destination: { all: true },
      },
    };
  } else {
    const value =
      workspace.referralDiscountType === "fixed_amount"
        ? {
            discountAmount: {
              amount: workspace.referralDiscountValue.toFixed(2),
              appliesOnEachItem: false,
            },
          }
        : {
            // Shopify expects a fraction: 10% -> 0.1
            percentage: Number(workspace.referralDiscountValue) / 100,
          };
    query = BASIC_DISCOUNT_MUTATION;
    variables = {
      discount: {
        title,
        code,
        startsAt,
        appliesOncePerCustomer: true,
        customerSelection: { all: true },
        customerGets: { value, items: { all: true } },
      },
    };
  }

  const response = await graphql(query, { variables });
  const body = await response.json();
  const result =
    body?.data?.discountCodeBasicCreate ??
    body?.data?.discountCodeFreeShippingCreate;

  const userErrors = result?.userErrors ?? [];
  if (userErrors.length > 0) {
    const taken = userErrors.some(
      (e: any) =>
        e?.code === "DUPLICATE" ||
        e?.code === "TAKEN" ||
        /taken|already/i.test(e?.message ?? ""),
    );
    if (taken) return "TAKEN";
    throw new Error(`Discount create failed: ${JSON.stringify(userErrors)}`);
  }
  return result?.codeDiscountNode?.id ?? null;
}

/**
 * Get-or-create the person's referral code. Idempotent; safe under
 * concurrent calls (unique constraint wins, loser re-reads).
 * Returns null when the program is disabled.
 */
export async function ensureReferralCode(args: {
  workspace: Workspace;
  person: Person;
  graphql: GraphqlFn;
  orderId?: string | null;
}): Promise<ReferralCode | null> {
  const { workspace, person, graphql, orderId } = args;
  if (!workspace.referralEnabled) return null;

  const existing = await prisma.referralCode.findUnique({
    where: {
      workspaceId_personId: { workspaceId: workspace.id, personId: person.id },
    },
  });
  if (existing) return existing;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode(person, attempt);

    // Reserved in Shopify first: our DB unique constraint is the backstop.
    let discountId: string | null;
    try {
      discountId = await createShopifyDiscount(graphql, workspace, code);
    } catch (error) {
      console.error(`Discount creation error for ${code}`, error);
      return null; // fail-silent doctrine: the card simply won't render a code
    }
    if (discountId === "TAKEN") continue; // collision in Shopify — next suffix

    try {
      return await prisma.referralCode.create({
        data: {
          workspaceId: workspace.id,
          personId: person.id,
          code,
          discountId,
          discountType: workspace.referralDiscountType,
          discountValue: workspace.referralDiscountValue,
          orderId: orderId ?? null,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        // Concurrent issuance for the same person — return the winner's row
        const winner = await prisma.referralCode.findUnique({
          where: {
            workspaceId_personId: {
              workspaceId: workspace.id,
              personId: person.id,
            },
          },
        });
        if (winner) return winner;
        continue; // code collision with another person — new suffix
      }
      throw error;
    }
  }

  console.error(
    `Could not allocate a referral code for person ${person.id} after 5 attempts`,
  );
  return null;
}

/**
 * Attribution: match an incoming order's discount codes against issued
 * referral codes; write a referral/redemption event linked to the REFERRER.
 * Called from ingestOrder — idempotent via the event dedupe key.
 */
export async function recordRedemptions(args: {
  workspaceId: string;
  shopDomain: string;
  order: any; // REST-shaped payload
  redeemerPersonId?: string | null;
}) {
  const { workspaceId, shopDomain, order, redeemerPersonId } = args;
  const discountCodes: any[] = Array.isArray(order?.discount_codes)
    ? order.discount_codes
    : [];
  if (discountCodes.length === 0) return;

  const { recordEvent } = await import("../models/ingest.server");

  for (const dc of discountCodes) {
    const codeStr = String(dc?.code ?? "").toUpperCase();
    if (!codeStr) continue;

    const referral = await prisma.referralCode.findUnique({
      where: { workspaceId_code: { workspaceId, code: codeStr } },
    });
    if (!referral) continue; // not one of ours

    await recordEvent({
      workspaceId,
      shopDomain,
      topic: "referral/redemption",
      resourceType: "redemption",
      // Keyed on order+code, NOT updated_at: an order redeems a given code
      // exactly once, however many times the order is updated or re-ingested.
      resourceId: `${order.id}:${codeStr}`,
      resourceUpdatedAt: null,
      payload: {
        code: codeStr,
        orderId: String(order.id),
        referrerPersonId: referral.personId,
        redeemerPersonId: redeemerPersonId ?? null,
        selfReferral:
          redeemerPersonId != null && redeemerPersonId === referral.personId,
        amount: dc?.amount ?? null,
        type: dc?.type ?? null,
      },
      personId: referral.personId, // the event belongs to the REFERRER
    });
  }
}
