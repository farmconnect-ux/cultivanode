// The last farm feed saved on the phone (PR-14, blueprint OFF-AC-02). Each time the open recommendations
// and farm alerts load, a copy is kept here per farm. With no signal the home screen shows that copy,
// marked with when it was saved, instead of an empty list. Nothing in it is ever sent back as farm data.
import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'cn.feed.v1';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type FeedKind = 'recommendations' | 'alerts';

export type CachedFeed<T> = { items: T[]; savedAt: string };

const key = (kind: FeedKind, farmId: string) => `${PREFIX}:${kind}:${farmId}`;

export async function saveFeed<T>(kind: FeedKind, farmId: string, items: T[], now: Date = new Date()): Promise<void> {
  const value: CachedFeed<T> = { items: items.slice(0, 50), savedAt: now.toISOString() };
  await AsyncStorage.setItem(key(kind, farmId), JSON.stringify(value)).catch(() => undefined);
}

/** The saved copy, or null when there is none, it cannot be read, or it is older than 30 days. */
export async function readFeed<T>(kind: FeedKind, farmId: string, now: number = Date.now()): Promise<CachedFeed<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(key(kind, farmId));
    if (!raw) return null;
    const v = JSON.parse(raw) as CachedFeed<T>;
    if (!Array.isArray(v.items) || typeof v.savedAt !== 'string') return null;
    const at = Date.parse(v.savedAt);
    if (!Number.isFinite(at) || now - at > MAX_AGE_MS) return null;
    return v;
  } catch {
    return null;
  }
}

/** True when an error looks like no signal rather than the server refusing. */
export function isOfflineError(e: unknown): boolean {
  const err = e as { message?: string; code?: string } | null;
  return Boolean(err) && !err?.code && /network|fetch|timed? ?out|abort|offline/i.test(err?.message ?? '');
}
