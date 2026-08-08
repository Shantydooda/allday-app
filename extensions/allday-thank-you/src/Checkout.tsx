import {
  reactExtension,
  useApi,
  useSubscription,
  BlockStack,
  Heading,
  TextBlock,
  Link,
  Text,
} from "@shopify/ui-extensions-react/checkout";

/**
 * The allday thank-you block — a doorway, not a deal.
 *
 * Product rules (PRD addendum, Aug 2026):
 *  - The customer chooses the LANE at /connect (socials OR share code —
 *    the either/or screen, driven by the workspace capture mode).
 *  - This card must never manufacture the expectation of a paid deal,
 *    and never hands anything out itself.
 *
 * Failure doctrine (kept from the original build spec §6): any error
 * renders NOTHING — never disturb the post-purchase moment. This card is
 * fully static (no network calls), so the only remaining failure mode is
 * the render itself, which the try/catch absorbs.
 *
 * DEMO NOTE: links to the localhost workspace. Swap APP_URL on deploy.
 * The proxy-backed original (gift + inline opt-in) lives in git history —
 * it predates the either/or rule and needs its backend hosted.
 */

const APP_URL = "http://localhost:3000";

export default reactExtension("purchase.thank-you.block.render", () => (
  <ThankYouCard />
));

function ThankYouCard() {
  try {
    return <CardInner />;
  } catch {
    return null;
  }
}

function CardInner() {
  const api = useApi<"purchase.thank-you.block.render">();
  const confirmation = useSubscription(api.orderConfirmation);
  const orderNumber = confirmation?.number ?? "";

  const connectUrl = `${APP_URL}/connect${orderNumber ? `?order_number=${encodeURIComponent(orderNumber)}` : ""}`;

  return (
    <BlockStack border="base" cornerRadius="base" padding="base" spacing="tight">
      <Heading level={2}>Your order comes with a perk</Heading>
      <TextBlock>
        Creators can connect their socials for paid collabs — or grab a share
        code that gives friends 10% off. One choice, then you&apos;re done.
      </TextBlock>
      <Link to={connectUrl} external>
        Choose your perk
      </Link>
      <Text appearance="subdued" size="small">
        Optional, and not a commitment — on either side.
      </Text>
    </BlockStack>
  );
}
