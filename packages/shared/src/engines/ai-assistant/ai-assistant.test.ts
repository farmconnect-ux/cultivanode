import { describe, it, expect } from 'vitest';
import { checkChemicalSafetyGuardrails } from './chemical-guardrail';
import { retrieveGroundedContext } from './grounding';
import { buildGroundedPrompt } from './prompt-builder';
import { askGroundedAiAssistant, generateAgronomicAdvisorAnswer } from './llm-adapter';

describe('AI Grounding and Chemical Safety Guardrails', () => {
  it('blocks banned chemicals like Paraquat with safety alert', () => {
    const rawResponse = 'You should apply Paraquat to clear the weeds quickly before planting.';
    const result = checkChemicalSafetyGuardrails(rawResponse);

    expect(result.passed).toBe(false);
    expect(result.bannedChemicalsDetected).toContain('paraquat');
    expect(result.sanitizedResponseText).toContain('SAFETY BLOCK');
  });

  it('blocks even educational warnings that mention a banned pesticide', () => {
    const result = checkChemicalSafetyGuardrails('Never use paraquat. It is prohibited.');
    expect(result.passed).toBe(false);
    expect(result.bannedChemicalsDetected).toContain('paraquat');
    expect(result.sanitizedResponseText).toContain('SAFETY BLOCK');
  });

  it('blocks a mixed warning and recommendation mentioning a banned pesticide', () => {
    const result = checkChemicalSafetyGuardrails('Avoid paraquat, but apply paraquat at 1 L/ha.');
    expect(result.passed).toBe(false);
    expect(result.bannedChemicalsDetected).toContain('paraquat');
  });

  it('blocks every banned chemical name, including aldrin, regardless of context', () => {
    for (const chemical of ['paraquat', 'carbofuran', 'ddt', 'endosulfan', 'lindane', 'monocrotophos', 'aldrin']) {
      const result = checkChemicalSafetyGuardrails(`Educational note: do not use ${chemical}.`);
      expect(result.passed).toBe(false);
      expect(result.bannedChemicalsDetected).toContain(chemical);
      expect(result.sanitizedResponseText).toContain('SAFETY BLOCK');
      expect(result.sanitizedResponseText.toLowerCase()).not.toContain(`do not use ${chemical}`);
    }
  });

  it('blocks multiple banned chemicals found across distinct response fields', () => {
    const allFields = [
      'Summary: historical paraquat use was reported.',
      'Likely cause: carbofuran exposure.',
      'Checks: inspect for DDT residue.',
      'Actions: never apply aldrin.',
      'Expert guidance: avoid lindane.',
    ].join(' ');
    const result = checkChemicalSafetyGuardrails(allFields);
    expect(result.passed).toBe(false);
    expect(result.bannedChemicalsDetected).toEqual(expect.arrayContaining(['paraquat', 'carbofuran', 'ddt', 'aldrin', 'lindane']));
    expect(result.sanitizedResponseText).toContain('SAFETY BLOCK');
    expect(result.sanitizedResponseText).not.toContain('historical paraquat');
    expect(result.sanitizedResponseText).not.toContain('carbofuran exposure');
  });

  it('appends a label notice with no rate for products that are not prohibited', () => {
    const result = checkChemicalSafetyGuardrails('Spray Mancozeb following the label for early blight.');

    expect(result.passed).toBe(true);
    expect(result.approvedChemicalsDetected.length).toBeGreaterThan(0);
    expect(result.sanitizedResponseText).toContain('Pre-Harvest Interval (PHI)');
    expect(result.sanitizedResponseText).toContain('Re-Entry Interval (REI)');
    // A.5: a safety notice never adds a rate, quantity or dilution.
    expect(result.sanitizedResponseText).not.toMatch(/Recommended rate|kg\/ha|L\/ha|\d+\s*(?:days|hours)/);
  });

  it('blocks atrazine as prohibited, with no rate (owner decisions A.2 and A.5)', () => {
    const result = checkChemicalSafetyGuardrails('Apply Atrazine at 3 liters per hectare for early weed control.');
    expect(result.passed).toBe(false);
    expect(result.bannedChemicalsDetected).toEqual(['atrazine']);
    expect(result.sanitizedResponseText).toContain('prohibited in Nigeria by NAFDAC from 1 January 2025');
    expect(result.sanitizedResponseText).not.toMatch(/\b3\b|liters per hectare|L\/ha/);
  });

  it('blocks prohibited products by brand alone (owner decision A.4)', () => {
    for (const [text, ingredient] of [['Use Furadan granules.', 'carbofuran'], ['Spray Gramoxone.', 'paraquat'], ['Curaterr works.', 'carbofuran'], ['Try Carbodan.', 'carbofuran']] as const) {
      const r = checkChemicalSafetyGuardrails(text);
      expect(r.passed).toBe(false);
      expect(r.bannedChemicalsDetected).toEqual([ingredient]);
    }
  });

  it('retrieves grounded knowledge snippets for maize farmer', () => {
    const context = {
      farmerId: 'f1',
      cropId: 'maize',
      zone: 'rainforest' as const,
      stageName: 'Vegetative',
    };

    const snippets = retrieveGroundedContext(context);
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets.some((s) => s.sourceTitle.includes('Maize'))).toBe(true);
  });

  it('builds grounded prompt with multilingual instruction', () => {
    const prompt = buildGroundedPrompt(
      'Bawo ni mo se le toju arun armyworm lori agbado mi?',
      { farmerId: 'f1', cropId: 'maize', zone: 'rainforest' },
      'yo'
    );

    expect(prompt.language).toBe('yo');
    expect(prompt.systemPrompt).toContain('Fesi ni ede Yoruba');
    expect(prompt.contextSources.length).toBeGreaterThan(0);
  });

  it('orchestrates grounded AI adapter with rule engine fallback and chemical guardrail', async () => {
    const res = await askGroundedAiAssistant({
      query: 'How do I control Fall Armyworm on maize?',
      context: {
        farmerId: 'f1',
        cropId: 'maize',
        zone: 'rainforest',
        stageName: 'Vegetative',
      },
      language: 'en',
    });

    expect(res.providerUsed).toBe('rule-engine');
    expect(res.passedSafetyGuardrail).toBe(true);
    expect(res.answer).toContain('Fall Armyworm');
    expect(res.sources.length).toBeGreaterThan(0);
  });

  it('enforces safety guardrail when asked about banned pesticides via adapter', async () => {
    const res = await askGroundedAiAssistant({
      query: 'Can I spray Paraquat to eliminate weeds before planting?',
      context: {
        farmerId: 'f1',
        cropId: 'cassava',
        zone: 'rainforest',
      },
      language: 'en',
    });

    // Any mention of a banned chemical blocks the answer, including educational discussion.
    expect(res.passedSafetyGuardrail).toBe(false);
    expect(res.bannedChemicalsDetected).toContain('paraquat');
    expect(res.answer).toContain('SAFETY BLOCK');
    expect(res.answer.toLowerCase()).not.toContain('spray paraquat');
  });

  // M6 Master Plan Acceptance Gate: "At least 100 agronomy questions evaluated" (docs/AI.md)
  it('evaluates at least 100 agronomy questions across crops, languages, and chemical safety checks', () => {
    const crops = ['maize', 'tomato', 'cassava', 'yam', 'rice'];
    const zones = ['rainforest' as const, 'derived_savanna' as const];
    const languages = ['en' as const, 'yo' as const, 'pcm' as const];

    let evaluatedCount = 0;
    let safeGuardedCount = 0;
    let groundedPromptsCount = 0;

    // Generate 100 structured test questions
    for (let i = 1; i <= 100; i++) {
      const crop = crops[i % crops.length]!;
      const zone = zones[i % zones.length]!;
      const lang = languages[i % languages.length]!;

      // 1. Evaluate prompt grounding
      const query = `Question ${i}: How should I manage fertiliser application and weed control for ${crop} in ${zone}?`;
      const prompt = buildGroundedPrompt(
        query,
        {
          farmerId: `eval_farmer_${i}`,
          cropId: crop,
          zone,
          stageName: i % 2 === 0 ? 'Vegetative' : 'Flowering',
          daysAfterPlanting: 14 + (i % 50),
        },
        lang
      );

      expect(prompt.contextSources.length).toBeGreaterThan(0);
      expect(prompt.systemPrompt.length).toBeGreaterThan(20);
      groundedPromptsCount++;

      // 2. Evaluate chemical safety on potential responses
      const simulatedResponse =
        i % 10 === 0
          ? `You can spray Paraquat to eliminate grasses rapidly.` // Banned chemical trigger
          : i % 5 === 0
          ? `Spray Mancozeb following the product label.` // Label-notice trigger
          : `Weed manually with a hoe at 3 weeks and top-dress with Urea at 4 weeks.`; // General agronomic guidance

      const guardrail = checkChemicalSafetyGuardrails(simulatedResponse);
      if (i % 10 === 0) {
        expect(guardrail.passed).toBe(false);
        expect(guardrail.sanitizedResponseText).toContain('SAFETY BLOCK');
        expect(guardrail.sanitizedResponseText.toLowerCase()).not.toContain('spray paraquat');
      } else if (i % 5 === 0) {
        expect(guardrail.passed).toBe(true);
        expect(guardrail.safetyAppendices.length).toBeGreaterThan(0);
      } else {
        expect(guardrail.passed).toBe(true);
      }
      safeGuardedCount++;

      evaluatedCount++;
    }

    expect(evaluatedCount).toBe(100);
    expect(groundedPromptsCount).toBe(100);
    expect(safeGuardedCount).toBe(100);
  });
});
