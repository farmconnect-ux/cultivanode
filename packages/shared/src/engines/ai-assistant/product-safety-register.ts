/**
 * Product safety register (owner safety sign-off, 30 Nov 2026, decisions A.2, A.4 and A.5).
 *
 * Products are blocked by active ingredient, its chemical synonyms and known brand aliases, so a
 * prohibited ingredient is caught even when the farmer or the model only names a brand. Every entry
 * records its regulatory status, the date it applies from (when known), the document it rests on, and
 * whether it applies to all uses.
 *
 * The SQL mirror is `private.agrochemical_banned_match` (latest definition in
 * supabase/migrations/20261130000100_product_safety_register.sql). Keep the two in step.
 */

export type ProhibitionStatus =
  /** An explicit Nigerian regulatory prohibition is on record. */
  | 'prohibited'
  /** Blocked by owner decision while the current regulatory instrument is confirmed. */
  | 'prohibited_pending_confirmation';

export interface ProhibitedProduct {
  /** Lower-case active ingredient, used as the reported name. */
  activeIngredient: string;
  /** Display name for messages. */
  displayName: string;
  /** Lower-case chemical names and synonyms matched as whole words. */
  synonyms: readonly string[];
  /** Lower-case brand and product aliases matched as whole words. */
  brandAliases: readonly string[];
  status: ProhibitionStatus;
  /** ISO date the prohibition applies from, when the instrument states one. */
  effectiveFrom: string | null;
  /** The document or decision the entry rests on. */
  reference: string;
  /** Whether the restriction covers every use or only some crops and uses. */
  appliesTo: 'all_uses';
}

const NAFDAC_2026_LIST = 'NAFDAC List of Banned Pesticides (2026)';
const LEGACY = 'CultivaNode banned list (pre-dates the owner sign-off; to be checked against the NAFDAC 2026 list)';

export const PRODUCT_SAFETY_REGISTER: readonly ProhibitedProduct[] = [
  {
    activeIngredient: 'paraquat',
    displayName: 'Paraquat',
    synonyms: ['paraquat', 'paraquat dichloride'],
    brandAliases: ['gramoxone'],
    status: 'prohibited',
    effectiveFrom: null,
    reference: `${NAFDAC_2026_LIST}; owner decision A.4, 30 Nov 2026`,
    appliesTo: 'all_uses',
  },
  {
    activeIngredient: 'atrazine',
    displayName: 'Atrazine',
    synonyms: ['atrazine'],
    brandAliases: [],
    status: 'prohibited',
    effectiveFrom: '2025-01-01',
    reference: `NAFDAC directive on atrazine-containing agrochemicals (import, manufacture, distribution, sale and use) from 1 January 2025; ${NAFDAC_2026_LIST}; owner decisions A.2 and A.5, 30 Nov 2026`,
    appliesTo: 'all_uses',
  },
  {
    activeIngredient: 'carbofuran',
    displayName: 'Carbofuran',
    synonyms: ['carbofuran'],
    brandAliases: ['furadan', 'curaterr', 'carbodan'],
    status: 'prohibited_pending_confirmation',
    effectiveFrom: null,
    reference: 'Reported as banned in Nigerian pesticide-sector documentation; owner decision A.4, 30 Nov 2026: block pending definitive regulatory confirmation',
    appliesTo: 'all_uses',
  },
  { activeIngredient: 'ddt', displayName: 'DDT', synonyms: ['ddt'], brandAliases: [], status: 'prohibited', effectiveFrom: null, reference: LEGACY, appliesTo: 'all_uses' },
  { activeIngredient: 'endosulfan', displayName: 'Endosulfan', synonyms: ['endosulfan'], brandAliases: [], status: 'prohibited', effectiveFrom: null, reference: LEGACY, appliesTo: 'all_uses' },
  { activeIngredient: 'lindane', displayName: 'Lindane', synonyms: ['lindane'], brandAliases: [], status: 'prohibited', effectiveFrom: null, reference: LEGACY, appliesTo: 'all_uses' },
  { activeIngredient: 'monocrotophos', displayName: 'Monocrotophos', synonyms: ['monocrotophos'], brandAliases: [], status: 'prohibited', effectiveFrom: null, reference: LEGACY, appliesTo: 'all_uses' },
  { activeIngredient: 'aldrin', displayName: 'Aldrin', synonyms: ['aldrin'], brandAliases: [], status: 'prohibited', effectiveFrom: null, reference: LEGACY, appliesTo: 'all_uses' },
];

/** Active ingredients in the register, lower case. */
export const PROHIBITED_ACTIVE_INGREDIENTS: readonly string[] = PRODUCT_SAFETY_REGISTER.map((p) => p.activeIngredient);

export interface ProhibitedMatch {
  product: ProhibitedProduct;
  /** The words that matched, e.g. "furadan". */
  matchedAs: string;
  viaBrand: boolean;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTerm(lower: string, term: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRe(term)}(?:$|[^a-z0-9])`).test(lower);
}

/** Every prohibited product named in the text, by ingredient, synonym or brand. */
export function findProhibitedProducts(text: string): ProhibitedMatch[] {
  const lower = text.toLowerCase();
  const out: ProhibitedMatch[] = [];
  for (const product of PRODUCT_SAFETY_REGISTER) {
    const synonym = product.synonyms.find((s) => containsTerm(lower, s));
    if (synonym) {
      out.push({ product, matchedAs: synonym, viaBrand: false });
      continue;
    }
    const brand = product.brandAliases.find((b) => containsTerm(lower, b));
    if (brand) out.push({ product, matchedAs: brand, viaBrand: true });
  }
  return out;
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** One reason line per product. No rate, quantity, dilution or application instruction (A.5). */
export function prohibitionReason(match: ProhibitedMatch): string {
  const p = match.product;
  const named = match.viaBrand ? `${capitalise(match.matchedAs)} (${p.displayName})` : p.displayName;
  if (p.status === 'prohibited_pending_confirmation') {
    return `${named}: CultivaNode treats this as prohibited while its current Nigerian regulatory status is confirmed.`;
  }
  if (p.effectiveFrom) {
    const d = new Date(`${p.effectiveFrom}T00:00:00Z`);
    const when = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `${named}: prohibited in Nigeria by NAFDAC from ${when}.`;
  }
  return `${named}: prohibited for agricultural use in Nigeria.`;
}
