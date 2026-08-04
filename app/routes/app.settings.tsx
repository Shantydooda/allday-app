import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useFetcher, useLoaderData } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  Text,
  Select,
  TextField,
  Checkbox,
  Button,
  InlineStack,
} from "@shopify/polaris";
import { TitleBar, useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { ensureWorkspace } from "../models/ingest.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const workspace = await ensureWorkspace(session.shop);
  return {
    enabled: workspace.referralEnabled,
    discountType: workspace.referralDiscountType,
    discountValue: Number(workspace.referralDiscountValue),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const workspace = await ensureWorkspace(session.shop);
  const form = await request.formData();

  const enabled = form.get("enabled") === "true";
  const discountType = String(form.get("discountType") ?? "percentage");
  const rawValue = Number(form.get("discountValue") ?? 10);

  if (!["percentage", "fixed_amount", "free_shipping"].includes(discountType)) {
    return { ok: false as const, error: "Unknown discount type" };
  }
  if (discountType !== "free_shipping" && !Number.isFinite(rawValue)) {
    return { ok: false as const, error: "Enter a number" };
  }
  if (discountType === "percentage" && (rawValue < 1 || rawValue > 100)) {
    return { ok: false as const, error: "Percentage must be between 1 and 100" };
  }
  if (discountType === "fixed_amount" && rawValue <= 0) {
    return { ok: false as const, error: "Amount must be greater than 0" };
  }

  await prisma.workspace.update({
    where: { id: workspace.id },
    data: {
      referralEnabled: enabled,
      referralDiscountType: discountType,
      // value is meaningless for free_shipping; keep the last numeric setting
      ...(discountType !== "free_shipping"
        ? { referralDiscountValue: rawValue }
        : {}),
    },
  });

  return { ok: true as const, error: null };
};

const TYPE_OPTIONS = [
  { label: "Percentage off", value: "percentage" },
  { label: "Fixed amount off", value: "fixed_amount" },
  { label: "Free shipping", value: "free_shipping" },
];

export default function Settings() {
  const initial = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [enabled, setEnabled] = useState(initial.enabled);
  const [discountType, setDiscountType] = useState(initial.discountType);
  const [discountValue, setDiscountValue] = useState(
    String(initial.discountValue),
  );

  const saving = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.data?.ok) shopify.toast.show("Referral settings saved");
    else if (fetcher.data?.error) shopify.toast.show(fetcher.data.error, { isError: true });
  }, [fetcher.data, shopify]);

  const save = () =>
    fetcher.submit(
      { enabled: String(enabled), discountType, discountValue },
      { method: "POST" },
    );

  return (
    <Page>
      <TitleBar title="Referral settings" />
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="h2" variant="headingMd">
                Referral reward
              </Text>
              <Text as="p" tone="subdued">
                Every customer gets a personal discount code on the thank-you
                page. Choose what their friends get when they use it. Changes
                apply to newly issued codes; existing codes keep their value.
              </Text>

              <Checkbox
                label="Referral program enabled"
                checked={enabled}
                onChange={setEnabled}
              />

              <Select
                label="Discount type"
                options={TYPE_OPTIONS}
                value={discountType}
                onChange={setDiscountType}
              />

              {discountType !== "free_shipping" ? (
                <TextField
                  label={
                    discountType === "percentage"
                      ? "Percentage off (%)"
                      : "Amount off (store currency)"
                  }
                  type="number"
                  value={discountValue}
                  onChange={setDiscountValue}
                  autoComplete="off"
                />
              ) : null}

              <InlineStack>
                <Button variant="primary" loading={saving} onClick={save}>
                  Save
                </Button>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
