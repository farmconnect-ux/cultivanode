import { beforeEach, describe, expect, it, vi } from 'vitest';

// PR-14 (OFF-AC-02, OFF-AC-03): the last feed is readable offline, and decisions made offline are queued and
// checked again by the server when they are sent.
const mockRpc = vi.fn();
const query = { select: vi.fn(() => query), eq: vi.fn(() => query), order: vi.fn(() => query), limit: vi.fn() };
const mockFrom = vi.fn(() => query);
vi.mock('../supabase', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }));
const mockReport = vi.fn();
vi.mock('../monitoring', () => ({ reportError: (...a: unknown[]) => mockReport(...a) }));
const mockStore = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => mockStore.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockStore.set(k, v),
    removeItem: async (k: string) => void mockStore.delete(k),
  },
}));
let uuid = 0;
vi.mock('expo-crypto', () => ({ randomUUID: () => `id-${++uuid}` }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } }));

const NOW = Date.parse('2026-11-30T06:00:00Z');
const row = (id: string, expires = '2026-12-29T06:00:00Z') => ({
  id, kind: 'recommendation', title: `Advice ${id}`, summary: 'Scout twice weekly.', evidence_refs: [], sufficiency: {},
  created_at: '2026-11-29T06:00:00Z', expires_at: expires,
});
const offline = { message: 'TypeError: Network request failed', code: '' };

describe('offline feed and queued decisions (PR-14)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockStore.clear();
  });

  it('shows the saved copy, marked with when it was saved, when there is no signal', async () => {
    const { loadRecommendationFeed } = await import('../recommendations');
    query.limit.mockResolvedValueOnce({ data: [row('r1'), row('r2', '2026-11-30T07:00:00Z')], error: null });
    const online = await loadRecommendationFeed('farm-1', NOW);
    expect(online.savedAt).toBeNull();
    expect(online.items.map((r) => r.id)).toEqual(['r1', 'r2']);

    query.limit.mockResolvedValueOnce({ data: null, error: offline });
    const later = await loadRecommendationFeed('farm-1', Date.parse('2026-11-30T08:00:00Z'));
    expect(later.savedAt).not.toBeNull();
    expect(later.items.map((r) => r.id)).toEqual(['r1']); // r2 expired since it was saved
    expect(mockReport).not.toHaveBeenCalled(); // no signal is not an error
  });

  it('queues a decision with no signal and hides it from the saved list', async () => {
    const { decideRecommendation, loadRecommendationFeed } = await import('../recommendations');
    query.limit.mockResolvedValueOnce({ data: [row('r1'), row('r2')], error: null });
    await loadRecommendationFeed('farm-1', NOW);

    mockRpc.mockResolvedValueOnce({ data: null, error: offline });
    expect(await decideRecommendation('r1', 'accepted', undefined, 'user-1')).toBe('queued');
    const { pending } = await import('../outbox');
    expect((await pending('rec_decision')).map((i) => i.payload.recommendation_id)).toEqual(['r1']);

    query.limit.mockResolvedValueOnce({ data: null, error: offline });
    expect((await loadRecommendationFeed('farm-1', NOW)).items.map((r) => r.id)).toEqual(['r2']);
  });

  it('sends the queued decision on sync, and drops it if the server no longer allows it', async () => {
    const { decideRecommendation } = await import('../recommendations');
    mockRpc.mockResolvedValue({ data: null, error: offline });
    await decideRecommendation('r1', 'accepted', undefined, 'user-1');
    await decideRecommendation('r2', 'rejected', undefined, 'user-1');

    const { flush, pending } = await import('../outbox');
    mockRpc.mockReset();
    mockRpc
      .mockResolvedValueOnce({ data: { status: 'accepted' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'This recommendation has expired.' } });
    const res = await flush();
    expect(res).toEqual({ sent: 1, left: 0 });
    expect(await pending('rec_decision')).toHaveLength(0);
    expect(mockRpc).toHaveBeenNthCalledWith(1, 'decide_fie_recommendation', { p_recommendation_id: 'r1', p_decision: 'accepted' });
    expect(mockReport).toHaveBeenCalledWith('mobile_outbox_stale', expect.any(Error), { kind: 'rec_decision' });
  });

  it('never queues a decision the server refused while online', async () => {
    const { decideRecommendation } = await import('../recommendations');
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'This recommendation has expired.' } });
    expect(await decideRecommendation('r1', 'accepted', undefined, 'user-1')).toBe('failed');
    const { pending } = await import('../outbox');
    expect(await pending()).toHaveLength(0);
  });
});
