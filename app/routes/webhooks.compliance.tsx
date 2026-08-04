import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import {
  handleCustomersDataRequest,
  handleCustomersRedact,
  handleShopRedact,
} from "../models/compliance.server";

/**
 * Mandatory GDPR compliance trio. Shopify requires 2xx within 5s;
 * each handler writes an immutable consent receipt as evidence.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
      await handleCustomersDataRequest(shop, payload);
      break;
    case "CUSTOMERS_REDACT":
      await handleCustomersRedact(shop, payload);
      break;
    case "SHOP_REDACT":
      await handleShopRedact(shop);
      break;
    default:
      console.warn(`Unhandled compliance topic ${topic} for ${shop}`);
  }

  return new Response();
};
