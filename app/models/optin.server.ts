/**
 * Opt-in lane (build spec §3): a declared social identity + an immutable
 * consent receipt, written together. Status starts at pending_confirmation —
 * the confirmation email that flips it to `asserted` is stubbed for now
 * (deliberate: double-confirm is the design, the sender comes later).
 */
import prisma from "../db.server";
import { Prisma } from "@prisma/client";

export const CONSENT_TEXT_VERSION = "v1";
export const CONSENT_TEXT =
  "I agree that this store may use my social handle to recognize me as a customer and contact me about creator collaborations. Withdraw anytime.";

const PLATFORMS = new Set(["instagram", "tiktok", "youtube", "other"]);

export function normalizeHandle(raw: string): string | null {
  const handle = raw.trim().replace(/^@+/, "").toLowerCase();
  // conservative: covers IG/TikTok/YT handle charsets
  if (!/^[a-z0-9._-]{2,60}$/.test(handle)) return null;
  return handle;
}

export async function recordOptIn(args: {
  workspaceId: string;
  personId: string;
  platform: string;
  handle: string;
  orderId?: string | null;
  evidence?: Record<string, unknown>;
}): Promise<{ ok: boolean; status?: string; error?: string }> {
  const platform = args.platform.trim().toLowerCase();
  if (!PLATFORMS.has(platform)) return { ok: false, error: "bad_platform" };

  const handle = normalizeHandle(args.handle);
  if (!handle) return { ok: false, error: "bad_handle" };

  let link;
  try {
    link = await prisma.identityLink.create({
      data: {
        workspaceId: args.workspaceId,
        personId: args.personId,
        platform,
        handle,
        method: "checkout_optin",
        status: "pending_confirmation",
        orderId: args.orderId ?? null,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      // Same person, same handle re-submitted (page refresh) — idempotent OK,
      // and deliberately no second consent receipt.
      const existing = await prisma.identityLink.findUnique({
        where: {
          workspaceId_personId_platform_handle: {
            workspaceId: args.workspaceId,
            personId: args.personId,
            platform,
            handle,
          },
        },
      });
      return { ok: true, status: existing?.status ?? "pending_confirmation" };
    }
    throw error;
  }

  // The receipt: immutable, scoped, evidence-carrying (build spec §3).
  await prisma.consentReceipt.create({
    data: {
      workspaceId: args.workspaceId,
      personId: args.personId,
      action: "optin_submitted",
      textVersion: CONSENT_TEXT_VERSION,
      scopes: ["identity_use"],
      evidence: {
        platform,
        handle,
        orderId: args.orderId ?? null,
        identityLinkId: link.id,
        consentText: CONSENT_TEXT,
        submittedAt: new Date().toISOString(),
        ...(args.evidence ?? {}),
      } as Prisma.InputJsonValue,
    },
  });

  return { ok: true, status: "pending_confirmation" };
}
