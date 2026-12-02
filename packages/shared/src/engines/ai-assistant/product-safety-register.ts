/**
 * Product safety register (owner safety sign-off, 30 Nov 2026, decisions A.2, A.4 and A.5).
 *
 * Products are blocked by active ingredient, its chemical synonyms and known brand aliases, so a
 * prohibited ingredient is caught even when the farmer or the model only names a brand. Every entry
 * records its regulatory status, the date it applies from (when known), the document it rests on, and
 * whether it applies to all uses.
 *
 * The SQL mirror is the table `private.prohibited_agrochemical_terms`, read by
 * `private.agrochemical_banned_match` (supabase/migrations/20261202000000_nafdac_banned_list_complete.sql).
 * Keep the two in step: `nafdac-banned-list.test.ts` fails when they differ.
 */

export type ProhibitionStatus =
  /** An explicit Nigerian regulatory prohibition is on record. */
  | 'prohibited'
  /** Blocked by owner decision while the current regulatory instrument is confirmed. */
  | 'prohibited_pending_confirmation';

export interface ProhibitedProduct {
  /** S/N on the NAFDAC list. */
  nafdacSerial: number;
  /** The name exactly as the NAFDAC list prints it. */
  printedName: string;
  /** Category as printed on the list, lower case. */
  category: string;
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

const NAFDAC_2026_LIST = 'NAFDAC VMAP, List of Banned Pesticide in Nigeria (List-of-Banned-Pesticides-2026.pdf, read 2 Dec 2026)';

/** One row of the NAFDAC list: printed S/N and name, category as printed, extra names, brands. */
type Row = [sn: number, printed: string, ingredient: string, display: string, category: string, synonyms: string[], brands: string[]];

// Fix 3 (2 Dec 2026): all 43 entries of the NAFDAC 2026 list, checked line by line against the PDF.
// The list prints S/N 24 twice (Endrin, Mirex) and has no 25; Mirex is recorded here as 25.
// Brand aliases are limited to well-documented products whose main or only insecticidal/herbicidal
// ingredient is the banned one. Generic words (e.g. "Bravo", "Cruiser", "Monitor") are left out to avoid
// blocking unrelated text; add more aliases only from a checked label.
const ROWS: Row[] = [
  [1, 'ALDRIN', 'aldrin', 'Aldrin', 'insecticide', [], []],
  [2, 'BINAPACRYL', 'binapacryl', 'Binapacryl', 'fungicide', [], []],
  [3, 'CAPTAFOL', 'captafol', 'Captafol', 'fungicide', [], []],
  [4, 'CHLORDANE', 'chlordane', 'Chlordane', 'insecticide', [], []],
  [5, 'CHLORDIMEFORM', 'chlordimeform', 'Chlordimeform', 'insecticide', [], []],
  [6, 'DDT', 'ddt', 'DDT', 'insecticide', ['dichlorodiphenyltrichloroethane'], []],
  [7, 'DIELDRIN', 'dieldrin', 'Dieldrin', 'insecticide', [], []],
  [8, 'DINOSEB & DINOSEB SALTS', 'dinoseb', 'Dinoseb (and its salts)', 'herbicide', [], []],
  [9, 'HEPTACHLOR', 'heptachlor', 'Heptachlor', 'herbicide (as printed)', [], []],
  [10, 'LINDANE', 'lindane', 'Lindane', 'insecticide', ['gamma hch', 'gamma bhc', 'gamma hexachlorocyclohexane'], ['gammalin']],
  [11, 'ETHYLENE DICHLORIDE', 'ethylene dichloride', 'Ethylene dichloride', 'fumigant', ['1,2-dichloroethane'], []],
  [12, 'PARATHION', 'parathion', 'Parathion', 'insecticide', ['ethyl parathion', 'parathion-ethyl'], ['folidol']],
  [13, 'METHYL PARATHION', 'methyl parathion', 'Methyl parathion', 'insecticide', ['parathion-methyl'], []],
  [14, 'PHOSPHAMIDON', 'phosphamidon', 'Phosphamidon', 'insecticide', [], []],
  [15, 'MONOCROPTOPHOS', 'monocrotophos', 'Monocrotophos', 'insecticide', ['monocroptophos'], ['nuvacron', 'azodrin']],
  [16, 'METHAMIDOPHOS', 'methamidophos', 'Methamidophos', 'insecticide', [], ['tamaron']],
  [17, 'CHLOROBENZILATE', 'chlorobenzilate', 'Chlorobenzilate', 'insecticide', [], []],
  [18, 'TOXAPHENE', 'toxaphene', 'Toxaphene', 'insecticide', ['camphechlor'], []],
  [19, 'PENTACHLOROPHENOL', 'pentachlorophenol', 'Pentachlorophenol', 'insecticide', [], []],
  [20, 'ETHYLENE OXIDE', 'ethylene oxide', 'Ethylene oxide', 'fumigant, disinfectant', [], []],
  [21, 'HCF (MIXED ISOMERS)/BHC', 'hch', 'HCH/BHC (mixed isomers)', 'insecticide', ['bhc', 'hcf', 'hexachlorocyclohexane', 'benzene hexachloride'], []],
  [22, 'EDB(1,2-DIBROMOETHENE)', 'edb', 'EDB (1,2-dibromoethane)', 'fumigant', ['1,2-dibromoethene', '1,2-dibromoethane'], []],
  [23, '2,4,5 TRICHLOROPHENOXY ACETIC ACID', '2,4,5-t', '2,4,5-T', 'herbicide', ['2,4,5 trichlorophenoxy acetic acid', '2,4,5-trichlorophenoxyacetic acid'], []],
  [24, 'ENDRIN', 'endrin', 'Endrin', 'insecticide', [], []],
  [25, 'MIREX', 'mirex', 'Mirex', 'insecticide', [], []],
  [26, 'ETHYLENE DIBROMIDE', 'ethylene dibromide', 'Ethylene dibromide', 'fumigant', [], []],
  [27, 'HEXACHLOROBENZENE', 'hexachlorobenzene', 'Hexachlorobenzene', 'fungicide', [], []],
  [28, 'ENDOSULPHAN', 'endosulfan', 'Endosulfan', 'acaricide, insecticide', ['endosulphan'], ['thiodan']],
  [29, 'DELTA HCH', 'delta hch', 'Delta-HCH', 'insecticide', ['delta bhc'], []],
  [30, 'FLOURACETAMIDE', 'fluoroacetamide', 'Fluoroacetamide', 'rodenticide', ['flouracetamide', 'fluoracetamide'], []],
  [31, 'PARAQUAT DICHLORIDE', 'paraquat', 'Paraquat', 'herbicide', ['paraquat dichloride'], ['gramoxone']],
  [32, 'CARBOFURAN', 'carbofuran', 'Carbofuran', 'insecticide', [], ['furadan', 'curaterr', 'carbodan']],
  [33, 'ATRAZINE', 'atrazine', 'Atrazine', 'herbicide', [], ['gesaprim', 'primextra']],
  [34, 'AMETRYN', 'ametryn', 'Ametryn', 'herbicide', ['ametryne'], ['gesapax']],
  [35, 'CHLOTHIANIDIN', 'clothianidin', 'Clothianidin', 'insecticide', ['chlothianidin'], ['poncho', 'dantotsu']],
  [36, 'CHLORPYRIFOS', 'chlorpyrifos', 'Chlorpyrifos', 'insecticide', [], ['dursban', 'lorsban']],
  [37, 'ANTHRAQUINONE', 'anthraquinone', 'Anthraquinone', 'bird repellent', [], []],
  [38, 'CARBENDAZIM', 'carbendazim', 'Carbendazim', 'fungicide', [], ['bavistin', 'derosal']],
  [39, 'CHLOROTHALONIL', 'chlorothalonil', 'Chlorothalonil', 'fungicide', [], ['daconil']],
  [40, 'OXADIARGYLE', 'oxadiargyl', 'Oxadiargyl', 'herbicide', ['oxadiargyle'], []],
  [41, 'THIACLOPRID', 'thiacloprid', 'Thiacloprid', 'insecticide', [], ['calypso', 'biscaya']],
  [42, 'METHOMYL', 'methomyl', 'Methomyl', 'insecticide', [], ['lannate']],
  [43, 'THIAMETHOXAM', 'thiamethoxam', 'Thiamethoxam', 'insecticide', [], ['actara', 'engeo', 'apron star']],
];

/** Every entry of the NAFDAC 2026 banned list, one per S/N, in list order. */
export const PRODUCT_SAFETY_REGISTER: readonly ProhibitedProduct[] = ROWS.map(
  ([sn, printed, ingredient, display, category, synonyms, brands]) => ({
    nafdacSerial: sn,
    printedName: printed,
    activeIngredient: ingredient,
    displayName: display,
    category,
    synonyms: [...new Set([ingredient, ...synonyms])],
    brandAliases: brands,
    status: 'prohibited' as const,
    // Atrazine: NAFDAC directive from 1 January 2025 (owner decisions A.2 and A.5, 30 Nov 2026).
    effectiveFrom: ingredient === 'atrazine' ? '2025-01-01' : null,
    reference: `${NAFDAC_2026_LIST}, S/N ${sn}${sn === 25 ? ' (printed as a second 24)' : ''}`,
    appliesTo: 'all_uses' as const,
  }),
);

/** Lower-case, letters and digits only, single spaces: "2,4,5-T" -> "2 4 5 t". The SQL mirror does the same. */
export function normaliseProductText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Every matching term with the ingredient it blocks. The SQL seed in the fix-3 migration must equal this list. */
export function prohibitedTerms(): { term: string; ingredient: string; kind: 'synonym' | 'brand' }[] {
  const out: { term: string; ingredient: string; kind: 'synonym' | 'brand' }[] = [];
  for (const p of PRODUCT_SAFETY_REGISTER) {
    for (const t of p.synonyms) out.push({ term: normaliseProductText(t), ingredient: p.activeIngredient, kind: 'synonym' });
    for (const t of p.brandAliases) out.push({ term: normaliseProductText(t), ingredient: p.activeIngredient, kind: 'brand' });
  }
  return out;
}

/** Active ingredients in the register, lower case. */
export const PROHIBITED_ACTIVE_INGREDIENTS: readonly string[] = PRODUCT_SAFETY_REGISTER.map((p) => p.activeIngredient);

export interface ProhibitedMatch {
  product: ProhibitedProduct;
  /** The words that matched, e.g. "furadan". */
  matchedAs: string;
  viaBrand: boolean;
}

/** Whole-word match on normalised text, the same rule as the SQL matcher. */
function containsTerm(normalised: string, term: string): boolean {
  return ` ${normalised} `.includes(` ${normaliseProductText(term)} `);
}

/** Every prohibited product named in the text, by ingredient, synonym or brand. */
export function findProhibitedProducts(text: string): ProhibitedMatch[] {
  const lower = normaliseProductText(text);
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

/**
 * Marketplace check (fix 3): a listing whose title or description names a banned product cannot be
 * published. Returns the message to show, or null. The database trigger
 * `marketplace_listings_banned_guard` enforces the same rule for every client.
 */
export function marketplaceListingProhibition(title: string, description?: string | null): string | null {
  const found = findProhibitedProducts(`${title} ${description ?? ''}`);
  if (found.length === 0) return null;
  return `This listing can't be published. ${found.map((m) => prohibitionReason(m)).join(' ')} Remove it from the title and description.`;
}
