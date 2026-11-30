// Recommendations on the phone (PR-9, blueprint Engine 1). Each audited assistant answer is stored as a
// recommendation (PR-8). The home screen lists the farm's open ones; the farmer accepts or rejects through
// decide_fie_recommendation, the same path as the website. Reads are farm-scoped by row level security.
import type { SupabaseClient } from '@supabase/supabase-js';
import { reportError } from './monitoring';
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
};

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
    }];
  });
}

/** Open recommendations for one farm, newest first. */
export async function loadOpenRecommendations(farmId: string): Promise<Recommendation[]> {
  const { data, error } = await loose
    .from('fie_recommendations')
    .select('id, kind, title, summary, evidence_refs, sufficiency, created_at, expires_at')
    .eq('farm_id', farmId)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(10);
  if (error) {
    reportError('recommendations_load_failed', error);
    return [];
  }
  return toRecommendations((data ?? []) as Row[]);
}

export async function decideRecommendation(id: string, decision: Decision, reason?: string): Promise<boolean> {
  const trimmed = reason?.trim();
  const { error } = await loose.rpc('decide_fie_recommendation', {
    p_recommendation_id: id,
    p_decision: decision,
    ...(trimmed ? { p_reason: trimmed.slice(0, 1000) } : {}),
  });
  if (error) {
    reportError('recommendation_decide_failed', error, { decision });
    return false;
  }
  return true;
}
