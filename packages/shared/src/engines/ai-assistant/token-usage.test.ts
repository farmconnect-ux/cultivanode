import { afterEach, describe, expect, it, vi } from 'vitest';
import { askGroundedAiAssistant } from './llm-adapter';

const context = { farmerId: 'f1', cropId: 'maize', zone: 'rainforest' as const, stageName: 'Vegetative' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('token usage (PR-13 metering)', () => {
  it('reads Claude usage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ content: [{ type: 'text', text: 'Scout early.' }], usage: { input_tokens: 900, output_tokens: 120 } })));
    const res = await askGroundedAiAssistant({ query: 'Pests?', context, anthropicApiKey: 'k' });
    expect(res.tokenUsage).toEqual({ inputTokens: 900, outputTokens: 120 });
    expect(res.modelAttempts).toBe(1);
  });

  it('reads Gemini usage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ candidates: [{ content: { parts: [{ text: 'Weed early.' }] } }], usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 80 } })));
    const res = await askGroundedAiAssistant({ query: 'Weeds?', context, geminiApiKey: 'k' });
    expect(res.tokenUsage).toEqual({ inputTokens: 700, outputTokens: 80 });
  });

  it('reads OpenAI usage and counts failed attempts', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('openai')
      ? json({ choices: [{ message: { content: 'Mulch the rows.' } }], usage: { prompt_tokens: 500, completion_tokens: 60 } })
      : new Response('down', { status: 500 }))));
    const res = await askGroundedAiAssistant({ query: 'Dry soil?', context, geminiApiKey: 'k', openaiApiKey: 'k', providerOrder: ['gemini', 'openai'] });
    expect(res.providerUsed).toBe('openai');
    expect(res.tokenUsage).toEqual({ inputTokens: 500, outputTokens: 60 });
    expect(res.modelAttempts).toBe(2);
  });

  it('has no usage when the rule engine answers', async () => {
    const res = await askGroundedAiAssistant({ query: 'Fertiliser for maize?', context });
    expect(res.providerUsed).toBe('rule-engine');
    expect(res.tokenUsage).toBeNull();
  });
});
