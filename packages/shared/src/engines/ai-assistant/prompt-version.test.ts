import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_LANGUAGE_INSTRUCTIONS,
  ASSISTANT_PROMPT_KEY,
  ASSISTANT_PROMPT_VERSION,
  ASSISTANT_SYSTEM_PROMPT,
  assistantPromptRegistrationContent,
  buildGroundedPrompt,
} from './prompt-builder';

// Audit PR-7. The content hash is pinned to the version in apps/web (assistant-prompt-version.test.ts).

describe('assistant prompt version', () => {
  it('uses keys and versions the prompt registry accepts', () => {
    expect(ASSISTANT_PROMPT_KEY).toMatch(/^[a-z][a-z0-9_.-]{1,99}$/);
    expect(ASSISTANT_PROMPT_VERSION).toMatch(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/);
  });

  it('builds the system prompt only from the registered text', () => {
    const ctx = { farmerId: 'f', cropId: 'maize' };
    expect(buildGroundedPrompt('q', ctx, 'en').systemPrompt).toBe(ASSISTANT_SYSTEM_PROMPT);
    expect(buildGroundedPrompt('q', ctx, 'yo').systemPrompt).toBe(`${ASSISTANT_SYSTEM_PROMPT}\n${ASSISTANT_LANGUAGE_INSTRUCTIONS.yo}`);
    expect(buildGroundedPrompt('q', ctx, 'pcm').systemPrompt).toBe(`${ASSISTANT_SYSTEM_PROMPT}\n${ASSISTANT_LANGUAGE_INSTRUCTIONS.pcm}`);
    const content = assistantPromptRegistrationContent();
    expect(content).toContain(ASSISTANT_SYSTEM_PROMPT);
    expect(content).toContain(ASSISTANT_LANGUAGE_INSTRUCTIONS.yo);
    expect(content).toContain(ASSISTANT_LANGUAGE_INSTRUCTIONS.pcm);
  });
});
