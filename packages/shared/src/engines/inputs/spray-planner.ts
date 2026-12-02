import type { ApprovedAgrochemical, FarmerSuppliedDose, SprayPlan } from './types';
import { findProhibitedProducts, prohibitionReason } from '../ai-assistant/product-safety-register';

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
    // Fix 2 (2 Dec): Ampligo is chlorantraniliprole + lambda-cyhalothrin, not emamectin benzoate, so it is
    // not an alias of this product. Proclaim is an emamectin benzoate product.
    brandName: 'Proclaim (Emamectin benzoate)',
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
 * The rates, spray volumes and PHI/REI values in the registry above have no such source, so they are
 * never used. Without a dose from the farmer the planner returns no quantities:
 * `doseStatus: 'no_verified_dose'` with `needsFarmerDose: true`, so the app asks for the rate on the
 * farmer's own label. With a farmer dose (owner refinement, 30 Nov 2026) it calculates from that dose
 * and labels the result `doseStatus: 'farmer_supplied'`: it is the farmer's figure, not CultivaNode's.
 * Prohibited products are refused either way, by ingredient and by brand.
 */
export function generateSprayPlan(
  chemicalId: string,
  areaHectares: number,
  applicationDate: string, // YYYY-MM-DD
  plannedHarvestDate: string, // YYYY-MM-DD
  knapsackTankLiters = 16,
  farmerDose?: FarmerSuppliedDose | null
): SprayPlan {
  const chemical = APPROVED_CHEMICALS_REGISTRY.find((c) => c.id === chemicalId);
  if (!chemical) {
    throw new Error(`Chemical not recognized in agrochemicals registry: ${chemicalId}`);
  }
  if (chemical.isBannedInNigeria) {
    throw new Error(`CRITICAL CHEMICAL SAFETY ERROR: ${chemical.brandName} is BANNED from agricultural use in Nigeria.`);
  }
  return planSprayFromFarmerDose({
    productName: chemical.brandName,
    activeIngredient: chemical.activeIngredient,
    areaHectares,
    applicationDate,
    plannedHarvestDate,
    knapsackTankLiters,
    farmerDose: farmerDose ?? null,
  });
}

export interface FarmerSprayRequest {
  productName: string;
  activeIngredient?: string | null;
  areaHectares: number;
  applicationDate: string; // YYYY-MM-DD
  plannedHarvestDate?: string | null; // YYYY-MM-DD
  knapsackTankLiters?: number;
  farmerDose: FarmerSuppliedDose | null;
}

const BASE_SAFETY_WARNINGS = [
  'Wear full PPE: nitrile gloves, protective eyewear, respirator mask, and rubber boots during mixing and spraying.',
  'Follow the Re-Entry Interval (REI) and Pre-Harvest Interval (PHI) printed on the product label.',
  'Do not spray in strong wind or when rain is expected soon.',
  'Rinse the knapsack sprayer away from water sources after use.',
];

export const NO_VERIFIED_DOSE_MESSAGE =
  'CultivaNode has no verified label dose for this product. Enter the rate printed on your own product label to work out ' +
  'the quantities. Check its current NAFDAC registration and approved label for your crop, and consult an agricultural ' +
  'extension officer before application.';

export const FARMER_DOSE_MESSAGE =
  'Calculated from the dose you entered from your own product label. This is not a CultivaNode recommendation: ' +
  'check the figures against the label for your crop before you mix or spray.';

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp;

function addDays(date: string, days: number): string | null {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function validDose(dose: FarmerSuppliedDose | null): dose is FarmerSuppliedDose {
  if (!dose) return false;
  if (!(dose.ratePerHa > 0 && dose.ratePerHa <= 1000) || (dose.unit !== 'L' && dose.unit !== 'kg')) return false;
  if (dose.sprayVolumeLitersPerHa != null && !(dose.sprayVolumeLitersPerHa > 0 && dose.sprayVolumeLitersPerHa <= 5000)) return false;
  if (dose.phiDays != null && !(Number.isInteger(dose.phiDays) && dose.phiDays >= 0 && dose.phiDays <= 365)) return false;
  if (dose.reiHours != null && !(Number.isInteger(dose.reiHours) && dose.reiHours >= 0 && dose.reiHours <= 720)) return false;
  return true;
}

/** Plan a spray for any product, including one not in the registry. Never uses a CultivaNode rate. */
export function planSprayFromFarmerDose(req: FarmerSprayRequest): SprayPlan {
  const prohibited = findProhibitedProducts(`${req.productName} ${req.activeIngredient ?? ''}`);
  if (prohibited.length > 0) {
    throw new Error(
      `CRITICAL CHEMICAL SAFETY ERROR: ${prohibited.map(prohibitionReason).join(' ')} It cannot be planned, even with your own dose.`
    );
  }
  if (!(req.areaHectares > 0)) throw new Error('Enter the area to spray in hectares.');
  const tank = req.knapsackTankLiters && req.knapsackTankLiters > 0 ? req.knapsackTankLiters : 16;
  const base = {
    productName: req.productName,
    activeIngredient: req.activeIngredient ?? '',
    areaHectares: req.areaHectares,
  };
  const dose = req.farmerDose;
  if (!validDose(dose)) {
    return {
      ...base,
      doseStatus: 'no_verified_dose',
      needsFarmerDose: true,
      doseSource: null,
      message: NO_VERIFIED_DOSE_MESSAGE,
      totalChemicalRequiredLitersOrKg: null,
      totalWaterVolumeLiters: null,
      knapsackTanksCount: null,
      dosePerTankMlOrGrams: null,
      preHarvestIntervalDays: null,
      earliestSafeHarvestDate: null,
      reEntryIntervalHours: null,
      safetyWarnings: [...BASE_SAFETY_WARNINGS],
    };
  }

  const total = round(dose.ratePerHa * req.areaHectares, 3);
  const water = dose.sprayVolumeLitersPerHa != null ? round(dose.sprayVolumeLitersPerHa * req.areaHectares, 1) : null;
  const tanks = water != null ? Math.ceil(water / tank) : null;
  const perTank = dose.sprayVolumeLitersPerHa != null ? round((dose.ratePerHa / dose.sprayVolumeLitersPerHa) * tank * 1000, 1) : null;
  const earliest = dose.phiDays != null ? addDays(req.applicationDate, dose.phiDays) : null;
  const warnings = [...BASE_SAFETY_WARNINGS];
  if (earliest && req.plannedHarvestDate && req.plannedHarvestDate < earliest) {
    warnings.unshift(
      `Your planned harvest (${req.plannedHarvestDate}) is before the end of the Pre-Harvest Interval you entered (${earliest}). Do not harvest before then.`
    );
  }
  if (dose.phiDays == null) warnings.push('You did not enter a Pre-Harvest Interval, so no safe-harvest date is shown. Read it from the label.');
  if (dose.sprayVolumeLitersPerHa == null) warnings.push('You did not enter a spray water volume, so the amount per tank is not shown. Read it from the label.');

  return {
    ...base,
    doseStatus: 'farmer_supplied',
    needsFarmerDose: false,
    doseSource: { kind: 'farmer_supplied', ratePerHa: dose.ratePerHa, unit: dose.unit },
    message: FARMER_DOSE_MESSAGE,
    totalChemicalRequiredLitersOrKg: total,
    totalWaterVolumeLiters: water,
    knapsackTanksCount: tanks,
    dosePerTankMlOrGrams: perTank,
    preHarvestIntervalDays: dose.phiDays ?? null,
    earliestSafeHarvestDate: earliest,
    reEntryIntervalHours: dose.reiHours ?? null,
    safetyWarnings: warnings,
  };
}
