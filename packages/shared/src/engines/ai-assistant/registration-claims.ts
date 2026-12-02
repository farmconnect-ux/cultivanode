/**
 * Fix 2 (2 Dec): CultivaNode never says or implies that a product is approved or registered by NAFDAC
 * unless the register holds both its registration number and the date someone checked it. Until then
 * every surface shows {@link REGISTRATION_NOT_VERIFIED}.
 *
 * Do not write the approval phrases these patterns match into code, prompts or seed text: the repo test
 * `nafdac-claims.test.ts` fails if they appear outside this file and test fixtures.
 */
export const REGISTRATION_NOT_VERIFIED = 'Registration not verified. Check the label.';

export interface ProductRegistrationRecord {
  /** NAFDAC registration number as printed on the label and checked in the register. */
  nafdacRegNo?: string | null;
  /** When a person checked the number against the NAFDAC register (ISO date). */
  verifiedAt?: string | null;
}

/** One line about a product's registration: the verified number and check date, or the not-verified line. */
export function registrationStatusLine(record?: ProductRegistrationRecord | null): string {
  const regNo = record?.nafdacRegNo?.trim();
  const checked = record?.verifiedAt ? new Date(record.verifiedAt) : null;
  if (!regNo || !checked || Number.isNaN(checked.getTime())) return REGISTRATION_NOT_VERIFIED;
  return `NAFDAC registration ${regNo}, checked ${checked.toISOString().slice(0, 10)}. Check that the label matches.`;
}

// "NAFDAC-approved", "NAFDAC registered", "approved by NAFDAC", "registered with NAFDAC", Yorùbá "ti NAFDAC fọwọsi".
const CLAIM_PATTERNS: RegExp[] = [
  /\bNAFDAC[\s-](?:approved|registered|certified|recommended)\s*/gi,
  /,?\s*\(?(?:which is |that is |is |are )?(?:approved|registered|certified|recommended) (?:by|with) NAFDAC\)?/gi,
  /\bti NAFDAC fọwọsi\s*/gi,
];

/** True when the text claims NAFDAC approval or registration. */
export function hasRegistrationClaim(text: string): boolean {
  return CLAIM_PATTERNS.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

/**
 * Removes unverified approval/registration claims from generated text (model output included).
 * "Spray NAFDAC-approved Emamectin benzoate" becomes "Spray Emamectin benzoate".
 */
export function stripRegistrationClaims(text: string): { text: string; stripped: boolean } {
  let out = text;
  for (const re of CLAIM_PATTERNS) out = out.replace(re, '');
  return { text: out, stripped: out !== text };
}
