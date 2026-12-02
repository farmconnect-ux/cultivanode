import { describe, expect, it } from 'vitest';
import { checkChemicalSafetyGuardrails } from './chemical-guardrail';
import { generateAgronomicAdvisorAnswer } from './llm-adapter';
import {
  REGISTRATION_NOT_VERIFIED,
  hasRegistrationClaim,
  registrationStatusLine,
  stripRegistrationClaims,
} from './registration-claims';
import { APPROVED_CHEMICALS_REGISTRY } from '../inputs/spray-planner';

// Fix 2 (2 Dec): no "approved/registered by NAFDAC" claim without a checked registration record,
// and Ampligo is not an emamectin benzoate product.

describe('product data', () => {
  it('does not list Ampligo as an emamectin benzoate product', () => {
    const emamectin = APPROVED_CHEMICALS_REGISTRY.filter((c) => /emamectin/i.test(c.activeIngredient));
    expect(emamectin).toHaveLength(1);
    expect(emamectin[0]!.brandName).toBe('Proclaim (Emamectin benzoate)');
    for (const c of APPROVED_CHEMICALS_REGISTRY) expect(c.brandName).not.toMatch(/ampligo/i);
  });
});

describe('registration status line', () => {
  it('says not verified without both a number and a check date', () => {
    expect(registrationStatusLine()).toBe(REGISTRATION_NOT_VERIFIED);
    expect(registrationStatusLine({ nafdacRegNo: 'A7-1234' })).toBe(REGISTRATION_NOT_VERIFIED);
    expect(registrationStatusLine({ verifiedAt: '2026-12-01' })).toBe(REGISTRATION_NOT_VERIFIED);
    expect(registrationStatusLine({ nafdacRegNo: ' ', verifiedAt: '2026-12-01' })).toBe(REGISTRATION_NOT_VERIFIED);
    expect(registrationStatusLine({ nafdacRegNo: 'A7-1234', verifiedAt: 'not a date' })).toBe(REGISTRATION_NOT_VERIFIED);
  });

  it('names the number and check date when both are recorded', () => {
    expect(registrationStatusLine({ nafdacRegNo: 'A7-1234', verifiedAt: '2026-12-01T10:00:00Z' })).toBe(
      'NAFDAC registration A7-1234, checked 2026-12-01. Check that the label matches.',
    );
  });
});

describe('claim detection and removal', () => {
  it.each([
    'Spray NAFDAC-approved Emamectin benzoate.',
    'Use a NAFDAC registered product.',
    'This product is approved by NAFDAC.',
    'Buy one registered with NAFDAC.',
    'Lo oogun ti NAFDAC fọwọsi.',
  ])('finds and removes the claim in %j', (text) => {
    expect(hasRegistrationClaim(text)).toBe(true);
    const out = stripRegistrationClaims(text);
    expect(out.stripped).toBe(true);
    expect(hasRegistrationClaim(out.text)).toBe(false);
  });

  it('leaves neutral wording alone', () => {
    const text = 'Check the NAFDAC registration number on the label.';
    expect(hasRegistrationClaim(text)).toBe(false);
    expect(stripRegistrationClaims(text)).toEqual({ text, stripped: false });
  });
});

describe('guardrail', () => {
  it('removes an approval claim from model output and adds the not-verified notice', () => {
    const r = checkChemicalSafetyGuardrails('Spray NAFDAC-approved Emamectin benzoate into the whorl.');
    expect(r.passed).toBe(true);
    expect(r.sanitizedResponseText).toContain('Spray Emamectin benzoate into the whorl.');
    expect(hasRegistrationClaim(r.sanitizedResponseText)).toBe(false);
    expect(r.sanitizedResponseText).toContain(REGISTRATION_NOT_VERIFIED);
  });

  it('adds the not-verified notice even when the product is not in the list', () => {
    const r = checkChemicalSafetyGuardrails('Use a NAFDAC-registered biological control.');
    expect(r.sanitizedResponseText).not.toMatch(/NAFDAC-registered/);
    expect(r.sanitizedResponseText).toContain(REGISTRATION_NOT_VERIFIED);
  });

  it('the product notice never calls the label NAFDAC-registered', () => {
    const r = checkChemicalSafetyGuardrails('Spray Mancozeb following the label for early blight.');
    expect(r.safetyAppendices.join(' ')).toContain(REGISTRATION_NOT_VERIFIED);
    expect(hasRegistrationClaim(r.sanitizedResponseText)).toBe(false);
  });
});

describe('fall armyworm answers', () => {
  it.each(['en', 'yo', 'pcm'] as const)('make no approval claim and do not name Ampligo (%s)', (lang) => {
    const raw = generateAgronomicAdvisorAnswer('How do I control fall armyworm on my maize?', { cropId: 'maize' } as never, lang);
    expect(raw).toMatch(/emamectin/i);
    expect(hasRegistrationClaim(raw)).toBe(false);
    expect(raw).not.toMatch(/ampligo/i);
    expect(checkChemicalSafetyGuardrails(raw).sanitizedResponseText).toContain(REGISTRATION_NOT_VERIFIED);
  });
});
