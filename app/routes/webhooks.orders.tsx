import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { ensureWorkspace, ingestOrder } from "../models/ingest.server";

/**
 * orders/create + orders/updated — the attribution trigger (build spec §2).
 * HMAC is verified by authenticate.webhook. Handlers must be fast and
 * idempotent: Shopify retries on non-2xx, and the dedupe key collapses
 * duplicate deliveries.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  const topicPath =
    topic === "ORDERS_CREATE" ? "orders/create" : "orders/updated";

  try {
    const workspace = await ensureWorkspace(shop);
    await ingestOrder({
      workspaceId: workspace.id,
      shopDomain: shop,
      topic: topicPath,
      order: payload,
    });
  } catch (error) {
    // Log and 200 anyway: a poison payload must not retry forever.
    // The failure doctrine (spec §6) says nothing here may block checkout flows.
    console.error(`Failed to ingest ${topicPath} for ${shop}`, error);
  }

  return new Response();
};
