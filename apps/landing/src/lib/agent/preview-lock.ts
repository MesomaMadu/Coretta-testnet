import type { TransactionPreview, TransactionDraft } from "./types";
import { hashPreview } from "./security";

export const DRAFT_TTL = 30 * 60_000;

export function isFreshDraft(createdAt: number, now = Date.now()) {
  return now >= createdAt && now - createdAt < DRAFT_TTL;
}

export function previewExpiry(preview: TransactionPreview) {
  return Math.min(preview.createdAt + DRAFT_TTL,
    preview.quoteExpiresAt === undefined ? Infinity : Date.parse(preview.quoteExpiresAt));
}

export async function buildLockedPreview(partial: TransactionDraft): Promise<TransactionPreview> {
  const createdAt = Date.now();
  const id = `prev_${createdAt}_${Math.random().toString(36).slice(2, 9)}`;
  const payload = { ...partial, id, createdAt };
  const previewHash = await hashPreview({ payload: JSON.stringify(payload) });
  return { ...payload, previewHash };
}

export async function verifyPreviewIntegrity(preview: TransactionPreview): Promise<boolean> {
  const { previewHash, ...payload } = preview;
  const hash = await hashPreview({ payload: JSON.stringify(payload) });
  const now = Date.now();
  return hash === previewHash && now >= preview.createdAt && now < previewExpiry(preview);
}
