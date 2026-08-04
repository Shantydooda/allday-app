import { json } from "@remix-run/node";
import prisma from "../db.server";

/**
 * /health — row counts proving data landed (repo notes, acceptance test).
 * Counts only, no PII. Public by design for the walking-skeleton phase.
 */
export const loader = async () => {
  const [workspaces, persons, events, consentReceipts, sessions, lastEvent] =
    await Promise.all([
      prisma.workspace.count(),
      prisma.person.count(),
      prisma.event.count(),
      prisma.consentReceipt.count(),
      prisma.session.count(),
      prisma.event.findFirst({
        orderBy: { receivedAt: "desc" },
        select: { topic: true, receivedAt: true },
      }),
    ]);

  const backfills = await prisma.workspace.findMany({
    select: {
      shopDomain: true,
      backfillStatus: true,
      backfillStartedAt: true,
      backfillCompletedAt: true,
      backfillError: true,
    },
  });

  return json({
    ok: true,
    counts: { workspaces, persons, events, consentReceipts, sessions },
    lastEvent,
    backfills,
    at: new Date().toISOString(),
  });
};
