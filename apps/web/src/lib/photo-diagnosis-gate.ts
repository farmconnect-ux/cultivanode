import "server-only";
import { randomUUID } from "node:crypto";
import type { AiAuditEventInput } from "@/lib/ai-audit";
import { recordAiAuditEvent } from "@/lib/ai-audit";
import type { VerifiedAiFarmCallerContext } from "@/lib/engines-api-helper";
import { isOn } from "@/lib/flags";
import { logger } from "@/lib/logger";

/**
 * Fix 1 (2 Dec): the `ai_photo_diagnosis` switch is enforced on the server for every path that can
 * send a crop photo to an AI provider, not only by hiding the camera button. A refused photo never
 * reaches a provider, the caller gets 403 with this message, and one `blocked` AI audit row records
 * the refusal against the farm.
 */
export const PHOTO_DIAGNOSIS_OFF_CODE = "PHOTO_DIAGNOSIS_DISABLED";
export const PHOTO_DIAGNOSIS_OFF_MESSAGE =
  "Photo diagnosis is switched off on CultivaNode right now, so the photo was not sent. Describe what you see in words instead.";
export const PHOTO_DIAGNOSIS_PROMPT_VERSION = "photo-diagnosis-refused-v1";

export function photoDiagnosisEnabled(): Promise<boolean> {
  return isOn("ai_photo_diagnosis");
}

type ContextRefs = NonNullable<AiAuditEventInput["contextRefs"]>;

/** Writes the one audit row for a refused photo. Returns false (and logs) if the row could not be written. */
export async function recordPhotoDiagnosisRefusal(
  caller: VerifiedAiFarmCallerContext,
  opts: { traceId?: string; surface: "assistant" | "scouting"; contextRefs: ContextRefs },
): Promise<boolean> {
  const traceId = opts.traceId ?? randomUUID();
  const audit = await recordAiAuditEvent(caller, {
    traceId,
    provider: "rule-engine",
    modelId: "none",
    promptVersion: PHOTO_DIAGNOSIS_PROMPT_VERSION,
    executionOutcome: "blocked",
    guardrailResult: {
      status: "blocked",
      rule_ids: ["photo_diagnosis_flag"],
      reason_codes: ["photo_diagnosis_disabled"],
      blocked: true,
    },
    contextRefs: opts.contextRefs,
  });
  if (!audit.ok) {
    logger.error("photo_diagnosis_refusal_audit_failed", { traceId, surface: opts.surface, code: audit.code });
    return false;
  }
  logger.info("photo_diagnosis_refused", { traceId, surface: opts.surface });
  return true;
}
