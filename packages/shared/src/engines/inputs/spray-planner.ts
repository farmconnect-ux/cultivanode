import type { ApprovedAgrochemical, SprayPlan } from './types';

export const APPROVED_CHEMICALS_REGISTRY: ApprovedAgrochemical[] = [
  {
    id: 'atrazine-500sc',
    brandName: 'Atrazine 500 SC',
    activeIngredient: 'Atrazine',
    category: 'herbicide',
    recommendedRateLitersOrKgPerHa: 3.0,
    sprayVolumeLitersPerHa: 200,
    preHarvestIntervalDays: 60,
    reEntryIntervalHours: 24,
    targetCrops: ['maize', 'sorghum'],
    targetPests: ['annual grasses', 'broadleaf weeds'],
    // Prohibited by NAFDAC from 1 January 2025 (owner decisions A.2 and A.5, 30 Nov 2026).
    isBannedInNigeria: true,
  },
  {
    id: 'glyphosate-360sl',
    brandName: 'ForceUp / Roundup 360 SL',
    activeIngredient: 'Glyphosate',
    category: 'herbicide',
    recommendedRateLitersOrKgPerHa: 4.0,
    sprayVolumeLitersPerHa: 200,
    preHarvestIntervalDays: 30,
    reEntryIntervalHours: 48,
    targetCrops: ['land_clearing', 'cassava_directed'],
    targetPests: ['perennial weeds', 'spear grass'],
    isBannedInNigeria: false,
  },
  {
    id: 'mancozeb-80wp',
    brandName: 'Dithane M-45 (Mancozeb 80 WP)',
    activeIngredient: 'Mancozeb',
    category: 'fungicide',
    recommendedRateLitersOrKgPerHa: 2.5,
    sprayVolumeLitersPerHa: 250,
    preHarvestIntervalDays: 7,
    reEntryIntervalHours: 24,
    targetCrops: ['tomato', 'pepper', 'yam'],
    targetPests: ['early blight', 'late blight', 'anthracnose'],
    isBannedInNigeria: false,
  },
  {
    id: 'emamectin-5sg',
    brandName: 'Proclaim / Ampligo (Emamectin benzoate)',
    activeIngredient: 'Emamectin Benzoate',
    category: 'insecticide',
    recommendedRateLitersOrKgPerHa: 0.25, // 250g/ha
    sprayVolumeLitersPerHa: 200,
    preHarvestIntervalDays: 7,
    reEntryIntervalHours: 12,
    targetCrops: ['maize', 'tomato'],
    targetPests: ['fall armyworm', 'tuta absoluta', 'fruit borer'],
    isBannedInNigeria: false,
  },
  {
    id: 'paraquat-dichloride',
    brandName: 'Gramoxone / Paraquat',
    activeIngredient: 'Paraquat Dichloride',
    category: 'herbicide',
    recommendedRateLitersOrKgPerHa: 3.0,
    sprayVolumeLitersPerHa: 200,
    preHarvestIntervalDays: 90,
    reEntryIntervalHours: 72,
    targetCrops: [],
    targetPests: [],
    isBannedInNigeria: true, // BANNED by NAFDAC
  },
];


/**
 * Spray plan request check. Owner safety principle (30 Nov 2026): every numerical chemical
 * recommendation needs an identifiable source, an applicable crop context and a documented review.
 * The rates, spray volumes and PHI/REI values in the registry above have no such source, so the planner
 * returns no dose, no quantities and no safe-harvest date: `doseStatus: 'no_verified_dose'`. It still
 * refuses prohibited products. A dose comes back only when an approved, sourced label protocol exists.
 */
export function generateSprayPlan(
  chemicalId: string,
  areaHectares: number,
  applicationDate: string, // YYYY-MM-DD
  plannedHarvestDate: string, // YYYY-MM-DD
  knapsackTankLiters = 16
): SprayPlan {
  const chemical = APPROVED_CHEMICALS_REGISTRY.find((c) => c.id === chemicalId);
  if (!chemical) {
    throw new Error(`Chemical not recognized in agrochemicals registry: ${chemicalId}`);
  }

  if (chemical.isBannedInNigeria) {
    throw new Error(`CRITICAL CHEMICAL SAFETY ERROR: ${chemical.brandName} is BANNED from agricultural use in Nigeria.`);
  }
  void applicationDate;
  void plannedHarvestDate;
  void knapsackTankLiters;

  return {
    productName: chemical.brandName,
    activeIngredient: chemical.activeIngredient,
    areaHectares,
    doseStatus: 'no_verified_dose',
    message:
      'CultivaNode has no verified label dose for this product. Check its current NAFDAC registration and approved label for your crop, ' +
      'follow the label rate, Pre-Harvest Interval (PHI) and Re-Entry Interval (REI), and consult an agricultural extension officer before application.',
    totalChemicalRequiredLitersOrKg: null,
    totalWaterVolumeLiters: null,
    knapsackTanksCount: null,
    dosePerTankMlOrGrams: null,
    preHarvestIntervalDays: null,
    earliestSafeHarvestDate: null,
    reEntryIntervalHours: null,
    safetyWarnings: [
      'Wear full PPE: nitrile gloves, protective eyewear, respirator mask, and rubber boots during mixing and spraying.',
      'Follow the Re-Entry Interval (REI) and Pre-Harvest Interval (PHI) printed on the product label.',
      'Do not spray in strong wind or when rain is expected soon.',
      'Rinse the knapsack sprayer away from water sources after use.',
    ],
  };
}
