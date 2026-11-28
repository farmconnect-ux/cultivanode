import { afterEach, describe, expect, it, vi } from 'vitest';
import { askGroundedAiAssistant, DEFAULT_AI_PROVIDER_ORDER, normaliseProviderOrder } from './llm-adapter';

// Batch 05.5a: Gemini is the primary provider, missing keys are not failures, one overall deadline.
const context = { farmerId: 'f1', cropId: 'maize', zone: 'rainforest' as const, stageName: 'Vegetative' };

const providerOf = (url: string) =>
  url.includes('anthropic') ? 'claude' : url.includes('generativelanguage') ? 'gemini' : url.includes('openai') ? 'openai' : 'other';

function reply(url: string, text: string) {
  const p = providerOf(url);
  const body =
    p === 'claude'
      ? { content: [{ type: 'text', text }] }
      : p === 'gemini'
        ? { candidates: [{ content: { parts: [{ text }] } }] }
        : { choices: [{ message: { content: text } }] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('provider order', () => {
  it('defaults to Gemini, then Claude, then OpenAI', () => {
    expect(DEFAULT_AI_PROVIDER_ORDER).toEqual(['gemini', 'claude', 'openai']);
    expect(normaliseProviderOrder(undefined)).toEqual(['gemini', 'claude', 'openai']);
  });

  it('accepts a configured order, drops junk and repeats, and never loses a provider', () => {
    expect(normaliseProviderOrder('Claude, openai')).toEqual(['claude', 'openai', 'gemini']);
    expect(normaliseProviderOrder(['openai', 'openai', 'llama', ''])).toEqual(['openai', 'gemini', 'claude']);
  });

  it('asks Gemini first when all three keys are set', async () => {
    const fetchMock = vi.fn(async (url: string) => reply(url, 'Scout the whorls.'));
    vi.stubGlobal('fetch', fetchMock);
    const res = await askGroundedAiAssistant({ query: 'Pests?', context, anthropicApiKey: 'a', geminiApiKey: 'g', openaiApiKey: 'o' });
    expect(res.providerUsed).toBe('gemini');
    expect(res.modelUsed).toBe('gemini-flash-latest');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.providerErrors).toEqual([]);
    expect(res.providersSkipped).toEqual([]);
  });

  it('honours a configured order', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => reply(url, 'ok')));
    const res = await askGroundedAiAssistant({ query: 'Pests?', context, anthropicApiKey: 'a', geminiApiKey: 'g', providerOrder: ['claude', 'gemini', 'openai'] });
    expect(res.providerUsed).toBe('claude');
  });
});

describe('honest provider errors', () => {
  it('does not list providers without a key as errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => reply(url, 'ok')));
    const res = await askGroundedAiAssistant({ query: 'Pests?', context, geminiApiKey: 'g' });
    expect(res.providerUsed).toBe('gemini');
    expect(res.providerErrors).toEqual([]);
    expect(res.providersSkipped).toEqual(['claude', 'openai']);
  });

  it('lists only the provider that was called and failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (providerOf(url) === 'gemini' ? new Response('bad key', { status: 401 }) : reply(url, 'Claude answer'))));
    const res = await askGroundedAiAssistant({ query: 'Pests?', context, geminiApiKey: 'g', anthropicApiKey: 'a' });
    expect(res.providerUsed).toBe('claude');
    expect(res.providerErrors).toHaveLength(1);
    expect(res.providerErrors[0]).toMatch(/^gemini gemini-flash-latest: .*401/);
    expect(res.providersSkipped).toEqual(['openai']);
  });

  it('uses the rule engine with no errors when no key is set at all', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await askGroundedAiAssistant({ query: 'Pests?', context });
    expect(res.providerUsed).toBe('rule-engine');
    expect(res.providerErrors).toEqual([]);
    expect(res.providersSkipped).toEqual(['gemini', 'claude', 'openai']);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('overall deadline', () => {
  it('stops starting providers once the deadline is used up', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    // Gemini "takes" 9.5 s and fails; with a 10 s budget nothing else may start.
    const fetchMock = vi.fn(async (url: string) => {
      now += 9_500;
      return providerOf(url) === 'gemini' ? new Response('slow', { status: 503 }) : reply(url, 'late');
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await askGroundedAiAssistant({ query: 'Pests?', context, geminiApiKey: 'g', anthropicApiKey: 'a', openaiApiKey: 'o', deadlineMs: 10_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.providerUsed).toBe('rule-engine');
    expect(res.providerErrors.filter((e) => e.includes('overall deadline'))).toHaveLength(3); // sonnet, haiku, openai
    vi.restoreAllMocks();
  });

  it('caps each call at the time left', async () => {
    const timeouts: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      timeouts.push(ms ?? 0);
      return realSetTimeout(fn, 0x7fffffff);
    }) as typeof setTimeout);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => reply(url, 'ok')));
    await askGroundedAiAssistant({ query: 'Pests?', context, geminiApiKey: 'g', timeoutMs: 30_000, deadlineMs: 5_000 });
    expect(timeouts[0]).toBeLessThanOrEqual(5_000);
    vi.restoreAllMocks();
  });
});
