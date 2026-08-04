import { useEffect, useState } from "react";
import {
  reactExtension,
  useApi,
  useShop,
  useSubscription,
  BlockStack,
  InlineStack,
  Heading,
  Text,
  TextBlock,
  Button,
  Link,
  TextField,
  Select,
} from "@shopify/ui-extensions-react/checkout";

/**
 * The thank-you card (build spec §5): code first (the gift, renders for
 * everyone), socials ask second (the cost, under a reciprocity frame).
 *
 * Failure doctrine (§6): any error at any point renders NOTHING. An
 * extension error here must never disturb the post-purchase moment.
 */
export default reactExtension("purchase.thank-you.block.render", () => (
  <ThankYouCard />
));

interface ThankYouData {
  enabled?: boolean;
  code?: string | null;
  discountType?: string;
  discountValue?: number | null;
  consentText?: string;
}

function rewardText(data: ThankYouData): string {
  if (data.discountType === "free_shipping") return "free shipping";
  if (data.discountType === "fixed_amount" && data.discountValue != null)
    return `${data.discountValue} off`;
  if (data.discountValue != null) return `${data.discountValue}% off`;
  return "a discount";
}

function ThankYouCard() {
  const api = useApi<"purchase.thank-you.block.render">();
  const shop = useShop();
  const confirmation = useSubscription(api.orderConfirmation);
  const orderId = confirmation?.order?.id;

  const [data, setData] = useState<ThankYouData | null>(null);
  const [failed, setFailed] = useState(false);

  const proxyBase = `https://${shop.myshopifyDomain}/apps/allday`;

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${proxyBase}/thank-you`, {
          method: "POST",
          // text/plain keeps this a CORS simple request (no preflight)
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: JSON.stringify({ orderId }),
        });
        const json = await res.json();
        if (!cancelled) setData(json);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId, proxyBase]);

  // Nothing to show (yet, or ever) — render nothing, never an error state.
  if (failed || !data?.enabled || !data?.code) return null;

  return (
    <BlockStack border="base" cornerRadius="base" padding="base" spacing="base">
      <GiftSection data={data} shopDomain={shop.myshopifyDomain} />
      <OptInSection
        proxyBase={proxyBase}
        orderId={String(orderId)}
        consentText={data.consentText}
      />
    </BlockStack>
  );
}

function GiftSection({
  data,
  shopDomain,
}: {
  data: ThankYouData;
  shopDomain: string;
}) {
  const shareUrl = `https://${shopDomain}/discount/${data.code}`;
  return (
    <BlockStack spacing="tight">
      <Heading level={2}>Your personal code</Heading>
      <TextBlock>
        Share it with friends — they get {rewardText(data)} on their first
        order with your code.
      </TextBlock>
      <InlineStack spacing="tight" blockAlignment="center">
        <Heading level={1}>{data.code}</Heading>
        <Link to={shareUrl} external>
          Share your link
        </Link>
      </InlineStack>
    </BlockStack>
  );
}

const PLATFORM_OPTIONS = [
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" },
  { value: "other", label: "Other" },
];

function OptInSection({
  proxyBase,
  orderId,
  consentText,
}: {
  proxyBase: string;
  orderId: string;
  consentText?: string;
}) {
  const [platform, setPlatform] = useState("instagram");
  const [handle, setHandle] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [hidden, setHidden] = useState(false);

  if (hidden) return null;

  if (done) {
    return (
      <TextBlock appearance="subdued">
        Thanks — we’ll be in touch about collabs. You can withdraw anytime.
      </TextBlock>
    );
  }

  const submit = async () => {
    if (!handle.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${proxyBase}/opt-in`, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ orderId, platform, handle }),
      });
      const json = await res.json();
      if (json?.ok) setDone(true);
      else setHidden(true); // silent per failure doctrine
    } catch {
      setHidden(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BlockStack spacing="tight">
      <Text emphasis="bold">Create content? Get collab offers.</Text>
      <InlineStack spacing="tight">
        <Select
          label="Platform"
          value={platform}
          onChange={setPlatform}
          options={PLATFORM_OPTIONS}
        />
        <TextField label="@handle" value={handle} onChange={setHandle} />
      </InlineStack>
      <Button kind="secondary" loading={submitting} onPress={submit}>
        Connect
      </Button>
      <TextBlock appearance="subdued" size="small">
        {consentText ??
          "By connecting, you agree this store may use your handle to recognize you as a customer and contact you about collaborations. Withdraw anytime."}
      </TextBlock>
    </BlockStack>
  );
}
