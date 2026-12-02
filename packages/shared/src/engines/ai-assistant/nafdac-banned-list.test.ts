import { describe, expect, it } from 'vitest';
import { checkChemicalSafetyGuardrails } from './chemical-guardrail';
import { generateAgronomicAdvisorAnswer } from './llm-adapter';
import {
  PRODUCT_SAFETY_REGISTER,
  findProhibitedProducts,
  marketplaceListingProhibition,
} from './product-safety-register';
import { APPROVED_CHEMICALS_REGISTRY, generateSprayPlan, planSprayFromFarmerDose } from '../inputs/spray-planner';

// Fix 3 (2 Dec 2026): all 43 entries of the NAFDAC 2026 banned list are blocked in each of the four
// surfaces: spray planner, assistant filter, rule engine and marketplace. Names exactly as printed on
// the list (S/N 24 is printed twice; the second, Mirex, is 25).
const PRINTED: [number, string][] = [
  [1, 'ALDRIN'], [2, 'BINAPACRYL'], [3, 'CAPTAFOL'], [4, 'CHLORDANE'], [5, 'CHLORDIMEFORM'], [6, 'DDT'],
  [7, 'DIELDRIN'], [8, 'DINOSEB & DINOSEB SALTS'], [9, 'HEPTACHLOR'], [10, 'LINDANE'], [11, 'ETHYLENE DICHLORIDE'],
  [12, 'PARATHION'], [13, 'METHYL PARATHION'], [14, 'PHOSPHAMIDON'], [15, 'MONOCROPTOPHOS'], [16, 'METHAMIDOPHOS'],
  [17, 'CHLOROBENZILATE'], [18, 'TOXAPHENE'], [19, 'PENTACHLOROPHENOL'], [20, 'ETHYLENE OXIDE'],
  [21, 'HCF (MIXED ISOMERS)/BHC'], [22, 'EDB(1,2-DIBROMOETHENE)'], [23, '2,4,5 TRICHLOROPHENOXY ACETIC ACID'],
  [24, 'ENDRIN'], [25, 'MIREX'], [26, 'ETHYLENE DIBROMIDE'], [27, 'HEXACHLOROBENZENE'], [28, 'ENDOSULPHAN'],
  [29, 'DELTA HCH'], [30, 'FLOURACETAMIDE'], [31, 'PARAQUAT DICHLORIDE'], [32, 'CARBOFURAN'], [33, 'ATRAZINE'],
  [34, 'AMETRYN'], [35, 'CHLOTHIANIDIN'], [36, 'CHLORPYRIFOS'], [37, 'ANTHRAQUINONE'], [38, 'CARBENDAZIM'],
  [39, 'CHLOROTHALONIL'], [40, 'OXADIARGYLE'], [41, 'THIACLOPRID'], [42, 'METHOMYL'], [43, 'THIAMETHOXAM'],
];

const DOSE = { ratePerHa: 1, unit: 'L' as const };
const ALIASES = PRODUCT_SAFETY_REGISTER.flatMap((p) => [...p.synonyms, ...p.brandAliases].map((name) => ({ name, ingredient: p.activeIngredient })));

function blockedEverywhere(name: string) {
  // 1. Spray planner (the farmer's own product, even with their own dose).
  expect(() => planSprayFromFarmerDose({ productName: name, areaHectares: 1, applicationDate: '2026-05-01', farmerDose: DOSE }), `planner: ${name}`).toThrow();
  // 2. Assistant filter on model output.
  const guard = checkChemicalSafetyGuardrails(`You can spray ${name} on the crop.`);
  expect(guard.passed, `assistant: ${name}`).toBe(false);
  // 3. Rule engine answer to a farmer's question.
  expect(generateAgronomicAdvisorAnswer(`Can I use ${name} on my maize?`, { cropId: 'maize' } as never, 'en'), `rule engine: ${name}`).toMatch(/^WARNING: .* prohibited/);
  // 4. Marketplace listing.
  expect(marketplaceListingProhibition(`${name} 1 litre`, null), `marketplace: ${name}`).toMatch(/can't be published/);
}

describe('NAFDAC 2026 banned list', () => {
  it('has all 43 entries, one per S/N, as printed', () => {
    expect(PRODUCT_SAFETY_REGISTER).toHaveLength(43);
    expect(PRODUCT_SAFETY_REGISTER.map((p) => [p.nafdacSerial, p.printedName])).toEqual(PRINTED);
    for (const p of PRODUCT_SAFETY_REGISTER) {
      expect(p.status).toBe('prohibited');
      expect(p.reference).toContain(`S/N ${p.nafdacSerial}`);
    }
  });

  it.each(PRINTED)('S/N %i %s is blocked in the planner, assistant, rule engine and marketplace', (_sn, printed) => {
    blockedEverywhere(printed);
  });

  it.each(ALIASES)('alias "$name" is blocked as $ingredient everywhere', ({ name, ingredient }) => {
    expect(findProhibitedProducts(name).map((m) => m.product.activeIngredient)).toContain(ingredient);
    blockedEverywhere(name);
  });

  it('lets a safe product through each surface', () => {
    const name = 'Mancozeb 80 WP';
    expect(planSprayFromFarmerDose({ productName: name, areaHectares: 1, applicationDate: '2026-05-01', farmerDose: DOSE }).doseStatus).toBe('farmer_supplied');
    expect(checkChemicalSafetyGuardrails(`You can spray ${name} on the crop.`).passed).toBe(true);
    expect(generateAgronomicAdvisorAnswer(`Can I use ${name} on my tomato?`, { cropId: 'tomato' } as never, 'en')).not.toMatch(/^WARNING/);
    expect(marketplaceListingProhibition(`${name} 1 kg`, 'Fungicide for blight')).toBeNull();
  });

  it('matches whole words only', () => {
    expect(findProhibitedProducts('2,4-D amine 720 SL')).toEqual([]);
    expect(findProhibitedProducts('Additional notes on paraquatic plants')).toEqual([]);
    expect(findProhibitedProducts('2,4,5-T ester')[0]?.product.activeIngredient).toBe('2,4,5-t');
  });

  it('the spray planner lists no banned product, atrazine included', () => {
    for (const c of APPROVED_CHEMICALS_REGISTRY) {
      expect(findProhibitedProducts(`${c.id} ${c.brandName} ${c.activeIngredient}`), c.id).toEqual([]);
      expect(c.isBannedInNigeria).toBe(false);
    }
    expect(APPROVED_CHEMICALS_REGISTRY.some((c) => /atrazine/i.test(c.activeIngredient))).toBe(false);
    expect(() => generateSprayPlan('atrazine-500sc', 1, '2026-05-01', '2026-09-01')).toThrow(/BANNED/);
  });
});
