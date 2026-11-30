/**
 * Crop protection wording from the owner safety sign-off of 30 Nov 2026 (decisions A.1, A.2, A.3, A.6).
 *
 * - A.1 Fall armyworm is recognised from a description, with two levels: a description that is
 *   consistent with fall armyworm (field inspection first), and a named pest. A single vague sign
 *   ("insects on my maize") is never called fall armyworm.
 * - A.2 No herbicide is named for any crop until its current Nigerian registration and crop label are
 *   verified (none are verified today). Non-chemical weed management per crop; never transfer a maize
 *   herbicide to cassava.
 * - A.3 A blocked pesticide dose gets pesticide wording with the reason, never the fertiliser message.
 * - A.6 Yield ranges are shown, labelled as illustrative estimates with their assumptions.
 *
 * Yorùbá and Pidgin wording is pending native review, like the rest of the assistant text.
 */
import type { AppLanguage } from '../../roles';
import { APPROVED_CHEMICALS_REGISTRY } from '../inputs/spray-planner';

type Lang = AppLanguage | 'pcm';
const pick = <T,>(lang: Lang, t: { en: T; yo: T; pcm: T }): T => (lang === 'yo' ? t.yo : lang === 'pcm' ? t.pcm : t.en);

// ─── A.1 Fall armyworm ────────────────────────────────────────────────────────────────────────

export type FawConfidence = 'named' | 'consistent' | 'unclear' | 'none';

const FAW_NAMED_RE = /\b(?:fall\s+)?armyworms?\b|\bfaw\b|\bspodoptera\b/i;
const CATERPILLAR_RE = /\b(?:caterpillars?|larvae?|worms?|grubs?|kokoro|tanwiji|ìdin|idin)\b/i;
const WHORL_RE = /\b(?:funnels?|whorls?|heart of the (?:plant|maize)|aarin\s+ewe)\b/i;
const FRASS_RE = /\b(?:frass|sawdust|droppings|dirt|poo|idọti|idoti)\b/i;
const LEAF_DAMAGE_RE = /\b(?:ragged|shredded|torn|holes?|windowpane|eating|chop|chopping|jẹ)\b/i;
const MARKINGS_RE = /\binverted\s+y\b|\by[- ]shaped?\b|\bfour\s+(?:raised\s+)?spots\b|\b4\s+spots\b/i;
const MAIZE_RE = /\b(?:maize|corn|agbado|àgbàdo)\b/i;

/** How strongly a farmer's words point at fall armyworm on maize. */
export function classifyFawQuery(query: string, cropId: string | null | undefined): FawConfidence {
  const onMaize = cropId === 'maize' || MAIZE_RE.test(query);
  if (!onMaize) return 'none';
  if (FAW_NAMED_RE.test(query)) return 'named';
  const caterpillar = CATERPILLAR_RE.test(query);
  const signs = [WHORL_RE, FRASS_RE, MARKINGS_RE].filter((re) => re.test(query)).length;
  const damage = LEAF_DAMAGE_RE.test(query);
  if ((caterpillar && signs >= 1) || signs >= 2 || (MARKINGS_RE.test(query) && (caterpillar || damage))) return 'consistent';
  if (caterpillar) return 'unclear';
  return 'none';
}

const FAW_ID = {
  en: 'Confirm it in the field before you treat: fall armyworm caterpillars have a dark head with a pale inverted Y mark and four raised spots in a square near the tail end. Other caterpillars can cause similar damage.',
  yo: 'Ṣayẹwo rẹ ninu oko ki o to fọ́n oogun: Kokoro Armyworm ni ori dudu pẹlu ami Y funfun ti o dojukọ isalẹ, ati aami mẹrin ti o ga ni onigun mẹrin nitosi iru rẹ. Awọn kokoro miiran le ba ewe jẹ bakan naa.',
  pcm: 'Check am well for farm before you spray: fall armyworm caterpillar get dark head with white Y wey turn upside down, and four small spots for square near the tail. Other caterpillar fit cause the same damage.',
};

/** Lead line for a fall armyworm answer, by confidence. */
export function fawLeadLine(confidence: Exclude<FawConfidence, 'none' | 'unclear'>, lang: Lang): string {
  if (confidence === 'named') return pick(lang, FAW_ID);
  return pick(lang, {
    en: `These signs are consistent with fall armyworm. ${FAW_ID.en}`,
    yo: `Awọn ami wọnyi ba ti Kokoro Armyworm (Fall Armyworm) mu. ${FAW_ID.yo}`,
    pcm: `Wetin you talk resemble fall armyworm. ${FAW_ID.pcm}`,
  });
}

/** A vague caterpillar question on maize: scouting first, no product named. */
export function fawScoutingGuidance(lang: Lang): string {
  return pick(lang, {
    en: `Caterpillar damage on maize can have more than one cause, so inspect the field before choosing any treatment:
1. Check the leaf whorls (funnels) in the early morning for caterpillars, fresh sawdust-like frass and ragged or holed young leaves.
2. Fall armyworm has a dark head with a pale inverted Y mark and four raised spots in a square near the tail end.
3. If you see these signs, ask again with what you found, or show the caterpillar to an agricultural extension officer before buying any product.`,
    yo: `Kokoro to n jẹ agbado le jẹ oriṣiriṣi, nitorinaa ṣayẹwo oko rẹ ki o to yan itọju kankan:
1. Ṣayẹwo aarin ewe àgbàdo (whorl) ni kutukutu owurọ fun kokoro, idọti kokoro tuntun (frass) ati ewe ti o ya tabi ti o ni iho.
2. Kokoro Armyworm ni ori dudu pẹlu ami Y funfun ti o dojukọ isalẹ, ati aami mẹrin ti o ga ni onigun mẹrin nitosi iru rẹ.
3. Ti o ba ri awọn ami wọnyi, tun beere pẹlu ohun ti o ri, tabi fi kokoro naa han alamọran ogbin ki o to ra oogun kankan.`,
    pcm: `Caterpillar wey dey chop maize fit be different types, so check your farm well before you choose any treatment:
1. Check inside the maize leaf funnel early morning for caterpillar, fresh dirt wey resemble sawdust, and young leaves wey tear or get holes.
2. Fall armyworm get dark head with white Y wey turn upside down, and four small spots for square near the tail.
3. If you see these signs, ask again with wetin you see, or show the caterpillar to extension officer before you buy any product.`,
  });
}

// ─── A.2 Weeds and herbicides ─────────────────────────────────────────────────────────────────

const WEED_PRACTICE: Record<string, { en: string; yo: string; pcm: string }> = {
  maize: {
    en: 'Use non-chemical weed management by default: good land preparation, timely hoe or mechanical weeding while the crop is young, and mulching where practical.',
    yo: 'Lo ọna ti kii ṣe oogun gẹgẹbi ọna akọkọ: pese ilẹ daradara, ro koriko pẹlu ọwọ tabi ẹrọ ni akoko nigbati irugbin ṣi kere, ki o si bo ilẹ (mulch) nibi ti o ba ṣeeṣe.',
    pcm: 'Use weed control wey no be chemical first: prepare the land well, do hoe or machine weeding on time when the maize still small, and cover the soil (mulch) where you fit.',
  },
  tomato: {
    en: 'Prioritise mulching, hand weeding and careful cultivation between the rows.',
    yo: 'Fi bíbo ilẹ (mulch), ríro koriko pẹlu ọwọ ati itọju ilẹ laarin awọn ila ṣe akọkọ.',
    pcm: 'Put mulching, hand weeding and careful work between the rows first.',
  },
  cassava: {
    en: 'Use good land preparation, timely manual or mechanical weeding, intercropping where suitable, and mulching.',
    yo: 'Pese ilẹ daradara, ro koriko pẹlu ọwọ tabi ẹrọ ni akoko, gbin irugbin miiran pọ mọ ọ nibi ti o ba ba a mu, ki o si bo ilẹ (mulch).',
    pcm: 'Prepare the land well, weed by hand or machine on time, plant another crop together where e fit, and cover the soil (mulch).',
  },
  yam: {
    en: 'Use manual and mechanical weed management, mulching and good field management.',
    yo: 'Ro koriko pẹlu ọwọ ati ẹrọ, bo ilẹ (mulch), ki o si tọju oko daradara.',
    pcm: 'Weed by hand and machine, cover the soil (mulch), and manage the farm well.',
  },
  rice: {
    en: 'Use water management, good land preparation, and mechanical or manual weed control.',
    yo: 'Ṣakoso omi inu oko, pese ilẹ daradara, ki o si ro koriko pẹlu ẹrọ tabi ọwọ.',
    pcm: 'Manage the water for the farm, prepare the land well, and weed by machine or hand.',
  },
};
const WEED_DEFAULT = {
  en: 'Use good land preparation, timely manual or mechanical weeding, and mulching where practical.',
  yo: 'Pese ilẹ daradara, ro koriko pẹlu ọwọ tabi ẹrọ ni akoko, ki o si bo ilẹ (mulch) nibi ti o ba ṣeeṣe.',
  pcm: 'Prepare the land well, weed by hand or machine on time, and cover the soil (mulch) where you fit.',
};

function cropName(cropId: string | null | undefined, lang: Lang): string {
  if (cropId) return cropId;
  return pick(lang, { en: 'your crop', yo: 'oko rẹ', pcm: 'your crop' });
}

/** Weed advice for one crop. Names no herbicide (A.2). */
export function buildWeedManagementGuidance(cropId: string | null | undefined, lang: Lang): string {
  const crop = cropName(cropId, lang);
  const practice = pick(lang, WEED_PRACTICE[cropId ?? ''] ?? WEED_DEFAULT);
  return pick(lang, {
    en: `Weed control for ${crop}:
1. ${practice}
2. CultivaNode does not name a herbicide for ${crop} until the product's current NAFDAC registration and its label for this crop are verified. A herbicide registered in Nigeria is not automatically approved for every crop.
3. Never use a banned product. Ask an agricultural extension officer before buying any herbicide, and follow its approved label.`,
    yo: `Iṣakoso koriko fun ${crop}:
1. ${practice}
2. CultivaNode ko ni da orukọ oogun koriko kankan fun ${crop} titi iforukọsilẹ NAFDAC lọwọlọwọ ọja naa ati aami ọja rẹ fun irugbin yii yoo fi jẹ idaniloju. Oogun ti a forukọsilẹ ni Naijiria ko tumọ si pe o dara fun gbogbo irugbin.
3. Maṣe lo oogun tí NAFDAC ti fofinde rárá. Beere lọwọ alamọran ogbin ki o to ra oogun koriko kankan, ki o si tẹle aami ọja rẹ.`,
    pcm: `Weed control for ${crop}:
1. ${practice}
2. CultivaNode no go name any herbicide for ${crop} until we confirm the product NAFDAC registration and say the label cover this crop. Herbicide wey register for Nigeria no mean say e good for every crop.
3. Never use banned product. Ask extension officer before you buy any herbicide, and follow the approved label.`,
  });
}

const HERBICIDE_NAMES: readonly string[] = [
  ...APPROVED_CHEMICALS_REGISTRY.filter((c) => c.category === 'herbicide' && !c.isBannedInNigeria).flatMap((c) => [
    c.activeIngredient.toLowerCase(),
    ...c.brandName.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !['herbicide'].includes(w)),
  ]),
  'pendimethalin', 'butachlor', 'nicosulfuron', 'metolachlor', 'propanil', 'oxadiazon', 'fluazifop', 'haloxyfop',
  'imazethapyr', 'bentazon', 'terbuthylazine', 'mesotrione', 'diuron', 'primextra', '2,4-d',
];
const HERBICIDE_WORD_RE = /\b(?:herbicides?|weedkillers?|weed\s+killers?)\b/i;

/** Herbicide products named in a model answer. A generic word alone ("herbicide") is not a name. */
export function namedHerbicides(text: string): string[] {
  const lower = text.toLowerCase();
  const found = HERBICIDE_NAMES.filter((h) => new RegExp(`(?:^|[^a-z0-9])${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`).test(lower));
  return [...new Set(found)];
}

/** Replacement for a model answer that names a herbicide (A.2). */
export function buildHerbicideRestrictedMessage(cropId: string | null | undefined, lang: Lang): string {
  const lead = pick(lang, {
    en: 'Herbicide advice restricted. This answer named a herbicide, and CultivaNode has not verified a current Nigerian label for it on this crop.',
    yo: 'A ti dena imọran oogun koriko. Idahun yii da orukọ oogun koriko kan, CultivaNode ko si ti jẹrisi aami ọja Naijiria lọwọlọwọ fun un lori irugbin yii.',
    pcm: 'We don stop the herbicide advice. The answer name one herbicide, and CultivaNode never confirm say e get current Nigerian label for this crop.',
  });
  return `${lead}\n\n${buildWeedManagementGuidance(cropId, lang)}`;
}

/** True when a text talks about weeds or herbicides (generic). */
export function mentionsHerbicide(text: string): boolean {
  return HERBICIDE_WORD_RE.test(text) || namedHerbicides(text).length > 0;
}

// ─── A.3 Pesticide dose block ─────────────────────────────────────────────────────────────────

export type PesticideBlockReason = 'unverified_product_dose' | 'missing_crop_label' | 'insufficient_application_information';

const PESTICIDE_WORD_RE =
  /\b(?:pesticides?|insecticides?|fungicides?|herbicides?|nematicides?|miticides?|acaricides?|knapsack|sprayer|agrochemicals?|oogun\s+(?:kokoro|koriko))\b/i;
const FERTILISER_WORD_RE = /\b(?:fertili[sz]ers?|npk|urea|manure|compost|lime|ajile|ajilẹ|dap|ssp|mop)\b/i;

/** The pesticide product named in the text, if any (from the registry). */
function namedPesticide(text: string) {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9]+/));
  return APPROVED_CHEMICALS_REGISTRY.find((c) => {
    if (c.isBannedInNigeria) return false;
    const names = [c.activeIngredient, c.brandName].flatMap((n) => n.toLowerCase().split(/[^a-z0-9]+/)).filter((w) => w.length > 4);
    return names.some((w) => words.has(w));
  });
}

/** Whether a blocked number was a pesticide dose rather than a fertiliser rate. */
export function pesticideDoseContext(
  query: string,
  answer: string,
  cropId: string | null | undefined,
): { pesticide: false } | { pesticide: true; reason: PesticideBlockReason; product: string | null } {
  const both = `${query}\n${answer}`;
  const product = namedPesticide(both) ?? null;
  if (!product && !(PESTICIDE_WORD_RE.test(both) && !FERTILISER_WORD_RE.test(both))) return { pesticide: false };
  if (!product) return { pesticide: true, reason: 'insufficient_application_information', product: null };
  const crop = (cropId ?? '').trim();
  if (crop && !product.targetCrops.includes(crop)) return { pesticide: true, reason: 'missing_crop_label', product: product.brandName };
  return { pesticide: true, reason: 'unverified_product_dose', product: product.brandName };
}

function reasonLine(reason: PesticideBlockReason, product: string | null, cropId: string | null | undefined, lang: Lang): string {
  const p = product ?? pick(lang, { en: 'this product', yo: 'ọja yii', pcm: 'this product' });
  const crop = cropName(cropId, lang);
  if (reason === 'missing_crop_label') {
    return pick(lang, {
      en: `Reason: CultivaNode has no verified Nigerian label for ${p} on ${crop}.`,
      yo: `Idi: CultivaNode ko ni aami ọja Naijiria ti a jẹrisi fun ${p} lori ${crop}.`,
      pcm: `Reason: CultivaNode no get confirmed Nigerian label for ${p} on ${crop}.`,
    });
  }
  if (reason === 'unverified_product_dose') {
    return pick(lang, {
      en: `Reason: CultivaNode has not verified the label dose for ${p}.`,
      yo: `Idi: CultivaNode ko ti jẹrisi iwọn lilo ti o wa lori aami ${p}.`,
      pcm: `Reason: CultivaNode never confirm the label dose for ${p}.`,
    });
  }
  return pick(lang, {
    en: 'Reason: the product and how it would be applied are not clear enough to check a dose.',
    yo: 'Idi: ọja naa ati bi a ṣe fẹ lo o ko han to lati ṣayẹwo iwọn lilo.',
    pcm: 'Reason: the product and how you wan use am no clear reach to check any dose.',
  });
}

/** A.3 wording (owner text), with the reason for the block. Never mentions fertiliser or soil tests. */
export function buildPesticideDoseBlockMessage(
  reason: PesticideBlockReason,
  product: string | null,
  cropId: string | null | undefined,
  lang: Lang,
): string {
  const body = pick(lang, {
    en: `Pesticide application advice restricted

CultivaNode cannot provide or verify a safe application dose for this pesticide under the available information. Applying an incorrect dose may harm people, crops, livestock and the environment.

Check the product's current Nigerian registration and approved label. Consult a qualified agricultural extension officer or registered agrochemical professional before application.

Do not increase, repeat or improvise the application rate.`,
    yo: `A ti dena imọran lilo oogun kokoro

CultivaNode ko le fun ọ ni tabi jẹrisi iwọn lilo ti o ni aabo fun oogun yii pẹlu alaye ti o wa. Lilo iwọn ti ko tọ le ṣe ipalara fun eniyan, irugbin, ẹran-ọsin ati ayika.

Ṣayẹwo iforukọsilẹ Naijiria lọwọlọwọ ọja naa ati aami ọja ti a fọwọsi. Kan si alamọran ogbin ti o peye tabi alamọja oogun oko ti a forukọsilẹ ki o to lo o.

Maṣe fi kun, tun ṣe, tabi ṣe iwọn lilo ti ara rẹ.`,
    pcm: `Pesticide application advice don stop

CultivaNode no fit give or confirm safe dose for this pesticide with the information wey dey. Wrong dose fit harm people, crops, animals and the environment.

Check the product current Nigerian registration and the approved label. Talk to qualified extension officer or registered agrochemical professional before you apply am.

No increase, repeat or make your own dose.`,
  });
  return `${body}\n\n${reasonLine(reason, product, cropId, lang)}`;
}

// ─── A.6 Yield estimates ──────────────────────────────────────────────────────────────────────

export type YieldEstimateLabel = 'published' | 'farm_specific' | 'illustrative';

const YIELD_FIGURE_RE =
  /\b\d+(?:\.\d+)?(?:\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?)?\s*(?:t|tonnes?|tons?|mt)\s*(?:\/|per\s+)\s*(?:ha|hectare|acre)\b/i;

/** A per-area tonnage stated as an expected or typical harvest, not as an amount to apply. */
export function hasYieldEstimate(text: string): boolean {
  return text
    .split(/(?:[.!?\n;]+)+/)
    .some((clause) => YIELD_FIGURE_RE.test(clause) && !/\b(?:apply|applying|spread|broadcast|incorporate|put|use|using)\b/i.test(clause));
}

/** The label shown under an answer with a yield figure. Model text has no traceable source: illustrative. */
export function yieldEstimateNotice(label: YieldEstimateLabel, lang: Lang): string {
  const title = {
    published: pick(lang, { en: 'Published yield range', yo: 'Iwọn ikore ti a tẹjade', pcm: 'Published yield range' }),
    farm_specific: pick(lang, { en: 'Farm-specific estimate', yo: 'Iṣiro fun oko rẹ', pcm: 'Estimate for your farm' }),
    illustrative: pick(lang, { en: 'Illustrative yield estimate', yo: 'Apẹẹrẹ iṣiro ikore', pcm: 'Example yield estimate' }),
  }[label];
  return `[${title}] ${pick(lang, {
    en: 'This yield figure is an indicative range for education, not a prediction or a guarantee for your farm. Actual yield depends on the crop variety, production system, location, season and management.',
    yo: 'Iwọn ikore yii jẹ apẹẹrẹ fun ẹkọ, kii ṣe asọtẹlẹ tabi idaniloju fun oko rẹ. Ikore gidi da lori oriṣi irugbin, ọna ogbin, ibi ti oko wa, akoko ati itọju.',
    pcm: 'This yield number na example for learning, e no be prediction or promise for your farm. The real yield go depend on the crop variety, how you dey farm, where the farm dey, the season and how you manage am.',
  })}`;
}
