import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { ensureWorkspace } from "../models/ingest.server";
import { ensureReferralCode } from "../services/referral.server";
import {
  ensureOrderPerson,
  orderAccessAllowed,
  parseOrderId,
} from "../services/thankyou.server";
import { CONSENT_TEXT } from "../models/optin.server";

/**
 * POST /apps/allday/thank-you (via app proxy → /proxy/thank-you)
 * Body (text/plain JSON to stay a CORS "simple request"): { orderId }
 * Returns the customer's referral code, issuing it on demand.
 *
 * Failure doctrine (§6): any error returns an empty 200 — the card
 * renders nothing; checkout is never disturbed.
 */

const respond = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });

export const loader = async (_args: LoaderFunctionArgs) => respond({});

export const action = async ({ request }: ActionFunctionArgs) => {
  try {
    const { session, admin } = await authenticate.public.appProxy(request);
    if (!session || !admin) return respond({});

    const body = JSON.parse(await request.text());
    const orderId = parseOrderId(body?.orderId);
    if (!orderId) return respond({});

    const workspace = await ensureWorkspace(session.shop);
    if (!workspace.referralEnabled) return respond({ enabled: false });

    const resolved = await ensureOrderPerson({
      workspaceId: workspace.id,
      shopDomain: session.shop,
      orderId,
      graphql: admin.graphql,
    });
    const loggedInCustomerId =
      new URL(request.url).searchParams.get("logged_in_customer_id") || null;
    if (
      !resolved.person ||
      !orderAccessAllowed({ resolved, loggedInCustomerId })
    ) {
      return respond({ enabled: true, code: null });
    }

    const referral = await ensureReferralCode({
      workspace,
      person: resolved.person,
      graphql: admin.graphql,
      orderId,
    });

    return respond({
      enabled: true,
      code: referral?.code ?? null,
      discountType: referral?.discountType ?? workspace.referralDiscountType,
      discountValue: referral ? Number(referral.discountValue) : null,
      consentText: CONSENT_TEXT,
    });
  } catch (error) {
    console.error("thank-you proxy error", error);
    return respond({});
  }
};
