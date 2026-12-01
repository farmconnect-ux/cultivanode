// Recommendations on the phone (PR-9, blueprint Engine 1). Each audited assistant answer is stored as a
// recommendation (PR-8). The home screen lists the farm's open ones; the farmer accepts or rejects through
// decide_fie_recommendation, the same path as the website. Reads are farm-scoped by row level security.
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOfflineError, readFeed, saveFeed } from './feed-cache';
import { reportError } from './monitoring';
import { enqueue, pending } from './outbox';
import { supabase } from './supabase';

const loose = supabase as unknown as SupabaseClient;

export type RecommendationKind = 'information' | 'risk' | 'recommendation';
export type Decision = 'accepted' | 'rejected' | 'modified';

export type Recommendation = {
  id: string;
  kind: RecommendationKind;
  title: string;
  summary: string;
  evidenceCount: number;
  missingCount: number;
  createdAt: string;
  expiresAt: string;
};

/** A list for the home screen. `savedAt` is set when it is the copy saved on the phone (no signal). */
export type RecommendationFeed = { items: Recommendation[]; savedAt: string | null };

type Row = {
  id: string;
  kind: string;
  title: string;
  summary: string;
  evidence_refs: unknown;
  sufficiency: unknown;
  created_at: string;
  expires_at: string;
};

const KINDS: RecommendationKind[] = ['information', 'risk', 'recommendation'];

/** Rows to cards. Unknown kinds and expired rows are dropped. */
export function toRecommendations(rows: Row[], now: number = Date.now()): Recommendation[] {
  return rows.flatMap((r) => {
    if (!KINDS.includes(r.kind as RecommendationKind) || Date.parse(r.expires_at) <= now) return [];
    const missing = (r.sufficiency as { missingInformation?: unknown } | null)?.missingInformation;
    return [{
      id: r.id,
      kind: r.kind as RecommendationKind,
      title: String(r.title ?? '').slice(0, 160),
      summary: String(r.summary ?? '').slice(0, 600),
      evidenceCount: Array.isArray(r.evidence_refs) ? r.evidence_refs.length : 0,
      missingCount: Array.isArray(missing) ? missing.length : 0,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
    }];
  });
}

/** Open recommendations for one farm, newest first. */
export async function loadOpenRecommendations(farmId: string): Promise<Recommendation[]> {
  return (await loadRecommendationFeed(farmId)).items;
}

/** Ids the farmer already decided on this phone that are still waiting to be sent. */
async function queuedDecisionIds(): Promise<Set<string>> {
  return new Set((await pending('rec_decision')).map((i) => String(i.payload.recommendation_id)));
}

/**
 * Open recommendations, saved on the phone each time they load (OFF-AC-02). With no signal the saved
 * copy is returned with the time it was saved; expired ones and ones already decided offline are left out.
 */
export async function loadRecommendationFeed(farmId: string, now: number = Date.now()): Promise<RecommendationFeed> {
  const queued = await queuedDecisionIds().catch(() => new Set<string>());
  const fresh = await fetchOpen(farmId, now);
  if (fresh) {
    await saveFeed('recommendations', farmId, fresh);
    return { items: fresh.filter((r) => !queued.has(r.id)), savedAt: null };
  }
  const saved = await readFeed<Recommendation>('recommendations', farmId, now);
  if (!saved) return { items: [], savedAt: null };
  return {
    items: saved.items.filter((r) => !queued.has(r.id) && !(r.expiresAt && Date.parse(r.expiresAt) <= now)),
    savedAt: saved.savedAt,
  };
}

async function fetchOpen(farmId: string, now: number): Promise<Recommendation[] | null> {
  const { data, error } = await loose
    .from('fie_recommendations')
    .select('id, kind, title, summary, evidence_refs, sufficiency, created_at, expires_at')
    .eq('farm_id', farmId)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) {
    if (!isOfflineError(error)) reportError('recommendations_load_failed', error);
    return null;
  }
  return toRecommendations((data ?? []) as Row[], now);
}

export type DecideOutcome = 'sent' | 'queued' | 'failed';

/**
 * Accept or reject. With no signal the decision waits in the outbox (OFF-AC-03) and is sent later through
 * the same RPC, which checks the recommendation again at that moment: one that expired or was decided
 * elsewhere in the meantime is refused and the queued decision is dropped, never forced through.
 */
export async function decideRecommendation(id: string, decision: Decision, reason?: string, userId?: string): Promise<DecideOutcome> {
  const trimmed = reason?.trim();
  const { error } = await sendDecision(id, decision, trimmed);
  if (!error) return 'sent';
  if (isOfflineError(error) && userId) {
    await enqueue('rec_decision', userId, { recommendation_id: id, decision, ...(trimmed ? { reason: trimmed.slice(0, 1000) } : {}) });
    return 'queued';
  }
  reportError('recommendation_decide_failed', error, { decision });
  return 'failed';
}

export function sendDecision(id: string, decision: Decision, reason?: string) {
  return loose.rpc('decide_fie_recommendation', {
    p_recommendation_id: id,
    p_decision: decision,
    ...(reason ? { p_reason: reason.slice(0, 1000) } : {}),
  });
}
