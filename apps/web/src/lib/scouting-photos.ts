import "server-only";
import { getCropById } from "@cultivanode/shared";
import { randomUUID } from "node:crypto";
import type { Database } from "@cultivanode/shared";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { recordAiAuditEvent } from "@/lib/ai-audit";
import { classifyVisionOutcome, firstConfiguredProvider, visionProviderForModel } from "@/lib/ai-audit-outcome";
import { aiConfig } from "@/lib/ai-config";
import { diagnoseCropPhotos, type CropImage } from "@/lib/ai-vision";
import { authorizeAiFarmClient } from "@/lib/engines-api-helper";
import { isOn } from "@/lib/flags";
import { logger } from "@/lib/logger";
import { recordPhotoDiagnosisRefusal } from "@/lib/photo-diagnosis-gate";

// Scouting photos live in the private "scouting-photos" bucket under {user id}/{observation id}/…
// Everything here runs with the farmer's own session, so storage and row policies still apply.
// The new columns and bucket are newer than the generated types, hence the untyped client.

export const SCOUT_BUCKET = "scouting-photos";
const MAX_PHOTOS = 4;
const MAX_BYTES = 8 * 1024 * 1024;

function sniff(b: Uint8Array): { mime: string; ext: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

export function checkScoutPhotos(files: File[]): string | null {
  if (files.length > MAX_PHOTOS) return `Add up to ${MAX_PHOTOS} photos.`;
  if (files.some((f) => f.size > MAX_BYTES)) return "Each photo must be under 8 MB.";
  return null;
}

/** Uploads the photos and returns their storage paths plus the images for the AI (no second download). */
export async function uploadScoutPhotos(
  db: SupabaseClient,
  uid: string,
  observationId: string,
  files: File[],
): Promise<{ paths: string[]; images: CropImage[] } | { error: string }> {
  const paths: string[] = [];
  const images: CropImage[] = [];
  for (const file of files.slice(0, MAX_PHOTOS)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniff(bytes);
    if (!kind) return { error: "Photos must be JPEG, PNG or WebP pictures." };
    const path = `${uid}/${observationId}/${crypto.randomUUID()}.${kind.ext}`;
    const { error } = await db.storage.from(SCOUT_BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
    if (error) return { error: "A photo couldn't be uploaded. Please try again." };
    paths.push(path);
    images.push({ mime: kind.mime, base64: Buffer.from(bytes).toString("base64") });
  }
  return { paths, images };
}

/** Short-lived links for showing the photos on a page (only the owner's photos resolve). */
export async function signedPhotoUrls(db: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const own = paths.filter((p) => p && !p.startsWith("http"));
  if (!own.length) return out;
  const { data } = await db.storage.from(SCOUT_BUCKET).createSignedUrls(own, 60 * 60);
  for (const row of data ?? []) if (row.path && row.signedUrl) out.set(row.path, row.signedUrl);
  return out;
}

async function downloadImages(db: SupabaseClient, paths: string[]): Promise<CropImage[]> {
  const images: CropImage[] = [];
  for (const path of paths.slice(0, MAX_PHOTOS)) {
    const { data } = await db.storage.from(SCOUT_BUCKET).download(path);
    if (!data) continue;
    const bytes = new Uint8Array(await data.arrayBuffer());
    const kind = sniff(bytes);
    if (kind) images.push({ mime: kind.mime, base64: Buffer.from(bytes).toString("base64") });
  }
  return images;
}

export type AnalyseOutcome = "done" | "off" | "not_configured" | "no_photos" | "not_found" | "no_consent" | "not_allowed" | "failed";

const PROMPT_VERSION = "photo-diagnosis-v1";

/**
 * Sends an observation's photos to the AI and stores its suggestion on the observation.
 * Pass `images` when they are already in memory (just uploaded); otherwise they are downloaded.
 *
 * PR-3 gate (audit 26 Nov, SC-01 / UI-AC-01): this is the one place all photo-diagnosis callers go
 * through, so it enforces, in order: the `ai_photo_diagnosis` flag, the observation's farm (via its
 * crop cycle, under the farmer's RLS), an active account, farm visibility and current `ai_intelligence`
 * consent. No image leaves the server before all of these pass. Every provider attempt then writes one
 * AI audit row, and the suggestion is only saved and shown once that row is written (fail closed).
 */
export async function analyseObservation(
  db: SupabaseClient,
  user: User,
  observationId: string,
  language: "en" | "yo",
  images?: CropImage[],
  opts: { auditRefusal?: boolean } = {},
): Promise<AnalyseOutcome> {
  const enabled = await isOn("ai_photo_diagnosis");
  // Saving an observation with photos while the switch is off is normal record keeping, not a request
  // for diagnosis: it stays silent. An explicit "analyse" request (the API and the Analyse button)
  // passes `auditRefusal`, so the refusal is recorded against the farm (fix 1, 2 Dec).
  if (!enabled && !opts.auditRefusal) return "off";
  const { data: obs } = await db
    .from("crop_observations")
    .select("id, category, title, description, photo_urls, crop_cycles ( id, crop_id, farm_id, farms ( state ) )")
    .eq("id", observationId)
    .maybeSingle();
  if (!obs) return enabled ? "not_found" : "off";
  const o = obs as unknown as {
    id: string;
    category: string;
    title: string;
    description: string;
    photo_urls: string[] | null;
    crop_cycles: { id: string; crop_id: string; farm_id: string; farms: { state: string | null } | null } | null;
  };
  // Without a crop cycle there is no farm to audit against, so the photos are not sent.
  const cycle = o.crop_cycles;
  if (!cycle?.farm_id) return enabled ? "not_found" : "off";

  const gate = await authorizeAiFarmClient(db as unknown as SupabaseClient<Database>, user, cycle.farm_id);
  if (!enabled) {
    // Nothing is sent to a provider. Audit only when the farm and caller check out.
    if (gate.authorized) {
      await recordPhotoDiagnosisRefusal(gate.caller, {
        surface: "scouting",
        contextRefs: [
          { source: "crop_observations", record_id: o.id },
          { source: "crop_cycles", record_id: cycle.id },
        ],
      });
    }
    return "off";
  }
  if (!gate.authorized) {
    if (gate.reason === "no_consent") return "no_consent";
    if (gate.reason === "inactive_account") return "not_allowed";
    if (gate.reason === "farm_not_visible") return "not_found";
    return "failed";
  }

  const pics = images ?? (await downloadImages(db, o.photo_urls ?? []));
  if (!pics.length) return "no_photos";
  const cropId = cycle.crop_id ?? "";
  const res = await diagnoseCropPhotos(pics, {
    crop: getCropById(cropId)?.commonName ?? (cropId.replace(/_/g, " ") || "unknown crop"),
    category: o.category.replace(/_/g, " "),
    title: o.title,
    description: o.description,
    state: cycle.farms?.state ?? null,
    language,
  });
  // No provider has a key, so nothing was sent anywhere and there is nothing to audit.
  if (!res.ok && res.error === "not_configured") return "not_configured";

  const c = await aiConfig();
  const executionOutcome = classifyVisionOutcome(c, res);
  const attempted = firstConfiguredProvider(c);
  const traceId = randomUUID();
  const audit = await recordAiAuditEvent(gate.caller, {
    traceId,
    provider: res.ok ? visionProviderForModel(c, res.model) : attempted.provider,
    modelId: (res.ok ? res.model : attempted.model).slice(0, 128),
    promptVersion: PROMPT_VERSION,
    executionOutcome,
    guardrailResult: !res.ok
      ? { status: "error", rule_ids: [], reason_codes: ["provider_execution_failed"], blocked: false }
      : res.guardrailBlocked
        ? { status: "blocked", rule_ids: ["nafdac_chemical_guardrail"], reason_codes: ["prohibited_chemical"], blocked: true }
        : { status: "passed", rule_ids: ["nafdac_chemical_guardrail"], reason_codes: [], blocked: false },
    contextRefs: [
      { source: "crop_observations", record_id: o.id },
      { source: "crop_cycles", record_id: cycle.id },
    ],
  });
  if (!audit.ok) {
    logger.error("photo_diagnosis_audit_failed", { traceId, code: audit.code });
    return "failed";
  }
  if (!res.ok) return "failed";

  const { error } = await db
    .from("crop_observations")
    .update({ ai_diagnosis: res.diagnosis, ai_model: res.model, ai_analysed_at: new Date().toISOString() })
    .eq("id", observationId);
  return error ? "failed" : "done";
}

export const ANALYSE_MESSAGE: Record<AnalyseOutcome, string> = {
  done: "The AI has looked at your photos. Check its suggestion below.",
  // Empty: saving photos while the switch is off stays silent. Explicit requests use PHOTO_DIAGNOSIS_OFF_MESSAGE.
  off: "",
  not_configured: "Photo analysis isn't set up yet.",
  no_photos: "Add a photo so the AI can look at it.",
  not_found: "Observation not found.",
  no_consent: "Turn on AI help in Privacy settings first. Your photos are only sent to the AI after you agree.",
  not_allowed: "Photo analysis isn't available for this account.",
  failed: "The AI couldn't look at the photos just now. Try “Analyse photos” again in a moment.",
};
