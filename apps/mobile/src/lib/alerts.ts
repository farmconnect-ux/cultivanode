// Farm alerts on the phone (Batch 05). The daily farm monitors raise in-app notifications whose kind
// starts with "farm_". The phone shows the open ones for the chosen farm and lets the farmer answer
// Useful / Not useful / Done through respond_to_intelligence_event, the same path as the website.
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOfflineError, readFeed, saveFeed } from './feed-cache';
import { reportError } from './monitoring';
import { enqueue, pending } from './outbox';
import { supabase } from './supabase';

const loose = supabase as unknown as SupabaseClient;

export const FARM_ALERT_KINDS = [
  'farm_operation_upcoming',
  'farm_operation_overdue',
  'farm_task_overdue',
  'farm_soil_test_needed',
  'farm_weather_risk',
  'farm_stock_low',
  'farm_stock_expiring',
  'farm_stock_shortfall',
  'farm_harvest_window',
  'farm_budget_overrun',
  'farm_maintenance_due',
  'farm_labour_shortfall',
  'farm_feed_running_out',
] as const;

export type FarmAlertKind = (typeof FARM_ALERT_KINDS)[number];
export type AlertResponse = 'useful' | 'not_useful' | 'done';

export type FarmAlert = {
  id: string;
  eventId: string;
  kind: FarmAlertKind;
  title: string;
  name: string;
  date: string | null;
  note: string;
  createdAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isKind = (k: unknown): k is FarmAlertKind => typeof k === 'string' && (FARM_ALERT_KINDS as readonly string[]).includes(k);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

type Row = { id: string; kind: string; data: unknown; created_at: string };

/** Turns notification rows into alerts for one farm. Rows of other kinds, other farms or without an event are dropped. */
export function toFarmAlerts(rows: Row[], farmId: string): FarmAlert[] {
  return rows.flatMap((r) => {
    const d = (r.data ?? {}) as Record<string, unknown>;
    if (!isKind(r.kind) || d.farm_id !== farmId || typeof d.event_id !== 'string' || !UUID.test(d.event_id)) return [];
    const date = typeof d.job_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d.job_date) ? d.job_date.slice(0, 10) : null;
    return [{
      id: r.id,
      eventId: d.event_id,
      kind: r.kind,
      title: str(d.title, 120),
      name: str(d.name, 120),
      date,
      note: str(d.note, 120),
      createdAt: r.created_at,
    }];
  });
}

/** Open (unanswered) farm alerts for a farm, newest first. */
export async function loadFarmAlerts(farmId: string): Promise<FarmAlert[]> {
  return (await loadFarmAlertFeed(farmId)).items;
}

/** Farm alerts, saved on the phone each time they load; with no signal the saved copy (OFF-AC-02). */
export async function loadFarmAlertFeed(farmId: string): Promise<{ items: FarmAlert[]; savedAt: string | null }> {
  const queued = new Set((await pending('alert_answer').catch(() => [])).map((i) => String(i.payload.notification_id)));
  const fresh = await fetchAlerts(farmId);
  if (fresh) {
    await saveFeed('alerts', farmId, fresh);
    return { items: fresh.filter((a) => !queued.has(a.id)), savedAt: null };
  }
  const saved = await readFeed<FarmAlert>('alerts', farmId);
  return saved ? { items: saved.items.filter((a) => !queued.has(a.id)), savedAt: saved.savedAt } : { items: [], savedAt: null };
}

async function fetchAlerts(farmId: string): Promise<FarmAlert[] | null> {
  const { data, error } = await loose
    .from('notifications')
    .select('id, kind, data, created_at')
    .in('kind', FARM_ALERT_KINDS as unknown as string[])
    .is('read_at', null)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) {
    if (!isOfflineError(error)) reportError('farm_alerts_load_failed', error);
    return null;
  }
  return toFarmAlerts((data ?? []) as Row[], farmId);
}

/** Sends one answer and marks the notification read. Returns the RPC error, if any. */
export async function sendAlertAnswer(notificationId: string, eventId: string, response: AlertResponse) {
  const { error } = await loose.rpc('respond_to_intelligence_event', { p_event_id: eventId, p_response: response });
  if (error) return error;
  await loose.rpc('mark_notifications_read', { p_ids: [notificationId] });
  return null;
}

/** Saves the farmer's answer, then marks the notification read so it leaves the list. */
export async function answerFarmAlert(alert: Pick<FarmAlert, 'id' | 'eventId'>, response: AlertResponse, userId?: string): Promise<boolean> {
  const error = await sendAlertAnswer(alert.id, alert.eventId, response);
  if (!error) return true;
  if (isOfflineError(error) && userId) {
    // No signal: the answer waits on the phone and is checked again by the server when it is sent.
    await enqueue('alert_answer', userId, { notification_id: alert.id, event_id: alert.eventId, response });
    return true;
  }
  reportError('farm_alerts_answer_failed', error, { response });
  return false;
}
