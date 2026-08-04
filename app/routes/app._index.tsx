import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData, useFetcher, useRevalidator } from "@remix-run/react";
import { useEffect } from "react";
import {
  Page,
  Layout,
  Text,
  Card,
  Button,
  Badge,
  BlockStack,
  InlineStack,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { ensureWorkspace } from "../models/ingest.server";
import { runBackfill } from "../services/backfill.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const workspace = await ensureWorkspace(session.shop);

  const [persons, events, consentReceipts, referralCodes, optIns, redemptions] =
    await Promise.all([
      prisma.person.count({ where: { workspaceId: workspace.id } }),
      prisma.event.count({ where: { workspaceId: workspace.id } }),
      prisma.consentReceipt.count({ where: { workspaceId: workspace.id } }),
      prisma.referralCode.count({ where: { workspaceId: workspace.id } }),
      prisma.identityLink.count({ where: { workspaceId: workspace.id } }),
      prisma.event.count({
        where: { workspaceId: workspace.id, topic: "referral/redemption" },
      }),
    ]);

  return {
    shop: session.shop,
    counts: { persons, events, consentReceipts, referralCodes, optIns, redemptions },
    backfill: {
      status: workspace.backfillStatus,
      startedAt: workspace.backfillStartedAt,
      completedAt: workspace.backfillCompletedAt,
      error: workspace.backfillError,
    },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  // Manual re-run; idempotent (dedupe keys), skipped if already running.
  void runBackfill(session.shop, admin.graphql).catch((error) =>
    console.error(`Manual backfill failed for ${session.shop}`, error),
  );
  return { started: true };
};

const STATUS_TONE: Record<string, "info" | "attention" | "success" | "critical"> =
  {
    pending: "attention",
    running: "info",
    completed: "success",
    failed: "critical",
  };

export default function Index() {
  const { shop, counts, backfill } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const revalidator = useRevalidator();
  const isStarting = fetcher.state !== "idle";

  // While a backfill runs, poll so the counts tick up live.
  useEffect(() => {
    if (backfill.status !== "running" && !fetcher.data?.started) return;
    const t = setInterval(() => revalidator.revalidate(), 3000);
    return () => clearInterval(t);
  }, [backfill.status, fetcher.data, revalidator]);

  return (
    <Page>
      <TitleBar title="allday" />
      <BlockStack gap="500">
        <Layout>
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between">
                  <Text as="h2" variant="headingMd">
                    Records pipeline — {shop}
                  </Text>
                  <Badge tone={STATUS_TONE[backfill.status] ?? "info"}>
                    {`backfill: ${backfill.status}`}
                  </Badge>
                </InlineStack>

                <InlineStack gap="600">
                  <BlockStack gap="100">
                    <Text as="p" variant="headingXl">
                      {counts.persons}
                    </Text>
                    <Text as="p" tone="subdued">
                      persons
                    </Text>
                  </BlockStack>
                  <BlockStack gap="100">
                    <Text as="p" variant="headingXl">
                      {counts.events}
                    </Text>
                    <Text as="p" tone="subdued">
                      events
                    </Text>
                  </BlockStack>
                  <BlockStack gap="100">
                    <Text as="p" variant="headingXl">
                      {counts.consentReceipts}
                    </Text>
                    <Text as="p" tone="subdued">
                      consent receipts
                    </Text>
                  </BlockStack>
                  <BlockStack gap="100">
                    <Text as="p" variant="headingXl">
                      {counts.referralCodes}
                    </Text>
                    <Text as="p" tone="subdued">
                      referral codes
                    </Text>
                  </BlockStack>
                  <BlockStack gap="100">
                    <Text as="p" variant="headingXl">
                      {counts.optIns}
                    </Text>
                    <Text as="p" tone="subdued">
                      social opt-ins
                    </Text>
                  </BlockStack>
                  <BlockStack gap="100">
                    <Text as="p" variant="headingXl">
                      {counts.redemptions}
                    </Text>
                    <Text as="p" tone="subdued">
                      redemptions
                    </Text>
                  </BlockStack>
                </InlineStack>

                {backfill.error ? (
                  <Text as="p" tone="critical">
                    Last backfill error: {backfill.error}
                  </Text>
                ) : null}

                <InlineStack gap="300">
                  <Button
                    variant="primary"
                    loading={isStarting}
                    onClick={() => fetcher.submit({}, { method: "POST" })}
                  >
                    Run backfill
                  </Button>
                  <Button onClick={() => revalidator.revalidate()}>
                    Refresh counts
                  </Button>
                </InlineStack>

                <Text as="p" tone="subdued" variant="bodySm">
                  Backfill pages historical customers and orders into the event
                  stream (idempotent — safe to re-run). New orders arrive live
                  via webhooks. Row counts are also served at /health.
                </Text>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </Page>
  );
}
