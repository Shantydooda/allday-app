import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { ensureWorkspace } from "../models/ingest.server";
import { recordOptIn } from "../models/optin.server";
import {
  ensureOrderPerson,
  orderAccessAllowed,
  parseOrderId,
} from "../services/thankyou.server";

/**
 * POST /apps/allday/opt-in (via app proxy → /proxy/opt-in)
 * Body (text/plain JSON): { orderId, platform, handle }
 * Creates an IdentityLink (pending_confirmation) + immutable ConsentReceipt.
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
    if (!session || !admin) return respond({ ok: false });

    const body = JSON.parse(await request.text());
    const orderId = parseOrderId(body?.orderId);
    const platform = String(body?.platform ?? "");
    const handle = String(body?.handle ?? "");
    if (!orderId || !platform || !handle) return respond({ ok: false });

    const workspace = await ensureWorkspace(session.shop);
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
      return respond({ ok: false });
    }

    const result = await recordOptIn({
      workspaceId: workspace.id,
      personId: resolved.person.id,
      platform,
      handle,
      orderId,
      evidence: {
        // server-captured context for the receipt (build spec §3)
        ua: request.headers.get("user-agent"),
        via: "thank_you_extension",
      },
    });

    return respond(result);
  } catch (error) {
    console.error("opt-in proxy error", error);
    return respond({ ok: false });
  }
};
