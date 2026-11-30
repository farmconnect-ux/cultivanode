import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRpc = vi.fn();
const query = {
  select: vi.fn(() => query),
  eq: vi.fn(() => query),
  order: vi.fn(() => query),
  limit: vi.fn(),
};
const mockFrom = vi.fn(() => query);

vi.mock('../supabase', () => ({ supabase: { from: mockFrom, rpc: mockRpc } }));
vi.mock('../monitoring', () => ({ reportError: vi.fn() }));
const mockStore = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => mockStore.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockStore.set(k, v),
    removeItem: async (k: string) => void mockStore.delete(k),
  },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'id-1' }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } }));

const NOW = Date.parse('2026-11-30T06:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', kind: 'recommendation', title: 'Scout for armyworm', summary: 'Scout twice weekly.',
  evidence_refs: [{ source: 'farms', record_id: 'f1' }, { source: 'crop_cycles', record_id: 'c1' }],
  sufficiency: { missingInformation: ['soil test'] },
  created_at: '2026-11-29T06:00:00Z', expires_at: '2026-12-29T06:00:00Z',
  ...over,
});

describe('recommendations on the phone (PR-9)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('turns rows into cards with evidence and missing counts', async () => {
    const { toRecommendations } = await import('../recommendations');
    const [r] = toRecommendations([row()], NOW);
    expect(r).toMatchObject({ id: 'r1', kind: 'recommendation', evidenceCount: 2, missingCount: 1 });
  });

  it('drops expired rows and unknown kinds', async () => {
    const { toRecommendations } = await import('../recommendations');
    const out = toRecommendations([row({ id: 'old', expires_at: '2026-11-30T05:59:59Z' }), row({ id: 'odd', kind: 'spam' }), row({ id: 'ok' })], NOW);
    expect(out.map((r) => r.id)).toEqual(['ok']);
  });

  it('tolerates missing evidence and sufficiency', async () => {
    const { toRecommendations } = await import('../recommendations');
    const [r] = toRecommendations([row({ evidence_refs: null, sufficiency: null })], NOW);
    expect(r).toMatchObject({ evidenceCount: 0, missingCount: 0 });
  });

  it('loads only open recommendations for the farm', async () => {
    query.limit.mockResolvedValueOnce({ data: [row({ expires_at: '2099-01-01T00:00:00Z' })], error: null });
    const { loadOpenRecommendations } = await import('../recommendations');
    const out = await loadOpenRecommendations('f1');
    expect(mockFrom).toHaveBeenCalledWith('fie_recommendations');
    expect(query.eq).toHaveBeenCalledWith('farm_id', 'f1');
    expect(query.eq).toHaveBeenCalledWith('status', 'open');
    expect(out).toHaveLength(1);
  });

  it('decides through the shared RPC', async () => {
    mockRpc.mockResolvedValueOnce({ data: { status: 'accepted' }, error: null });
    const { decideRecommendation } = await import('../recommendations');
    await decideRecommendation('r1', 'accepted');
    expect(mockRpc).toHaveBeenCalledWith('decide_fie_recommendation', expect.objectContaining({ p_recommendation_id: 'r1', p_decision: 'accepted' }));
  });
});
