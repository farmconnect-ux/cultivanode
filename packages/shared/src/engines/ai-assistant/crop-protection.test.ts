import { describe, expect, it } from 'vitest';
import {
  buildPesticideDoseBlockMessage,
  buildWeedManagementGuidance,
  classifyFawQuery,
  hasYieldEstimate,
  namedHerbicides,
  pesticideDoseContext,
} from './crop-protection';
import { validateAgainstStandard } from '../agronomy/standards';
import { findProhibitedProducts } from './product-safety-register';

describe('owner safety sign-off, 30 Nov 2026', () => {
  it('A.1 grades fall armyworm descriptions and never names it from one vague sign', () => {
    expect(classifyFawQuery('FAW on my farm', 'maize')).toBe('named');
    expect(classifyFawQuery('Caterpillars inside the maize funnel', null)).toBe('consistent');
    expect(classifyFawQuery('Sawdust in the whorl', 'maize')).toBe('consistent');
    expect(classifyFawQuery('Caterpillar with an inverted Y on the head', 'maize')).toBe('consistent');
    expect(classifyFawQuery('There are caterpillars on my maize', 'maize')).toBe('unclear');
    expect(classifyFawQuery('Caterpillars inside the funnel', 'tomato')).toBe('none');
  });

  it('A.2 weed guidance names no herbicide for any of the five crops', () => {
    for (const crop of ['maize', 'tomato', 'cassava', 'yam', 'rice', 'cowpea']) {
      for (const lang of ['en', 'yo', 'pcm'] as const) {
        const text = buildWeedManagementGuidance(crop, lang);
        expect(namedHerbicides(text)).toEqual([]);
        expect(text).toContain('NAFDAC');
        expect(text.toLowerCase()).not.toContain('atrazine');
        expect(text).not.toMatch(/\d+\s*(?:kg|l|ml|g|%)\b/i);
      }
    }
    expect(buildWeedManagementGuidance('cassava', 'en')).toContain('intercropping');
    expect(buildWeedManagementGuidance('rice', 'en')).toContain('water management');
  });

  it('A.3 a blocked pesticide dose names the reason and never mentions fertiliser', () => {
    expect(pesticideDoseContext('Emamectin dose?', 'Mix 50 ml per 16 L knapsack.', 'maize')).toEqual({ pesticide: true, reason: 'unverified_product_dose', product: 'Proclaim / Ampligo (Emamectin benzoate)' });
    expect(pesticideDoseContext('Mancozeb on cassava?', 'Use 2 kg/ha.', 'cassava')).toMatchObject({ reason: 'missing_crop_label' });
    expect(pesticideDoseContext('Insecticide for beans?', 'Mix 30 ml per litre.', 'cowpea')).toMatchObject({ reason: 'insufficient_application_information' });
    expect(pesticideDoseContext('How much NPK?', 'Apply 120 kg/ha of NPK.', 'maize')).toEqual({ pesticide: false });
    for (const lang of ['en', 'yo', 'pcm'] as const) {
      const msg = buildPesticideDoseBlockMessage('missing_crop_label', 'Mancozeb', 'cassava', lang);
      expect(msg.toLowerCase()).not.toMatch(/fertili[sz]er|soil test|ajile|idanwo ilẹ/);
      expect(msg).not.toMatch(/\d+\s*(?:kg|l|ml|g|%)\b/i);
    }
  });

  it('A.6 yield figures are recognised, application tonnages are not', () => {
    expect(hasYieldEstimate('A good field gives about 2-3 t/ha.')).toBe(true);
    expect(hasYieldEstimate('Apply 3 tonnes/ha of poultry manure.')).toBe(false);
  });

  it('A.4 blocks by ingredient and brand, and the GAP standard restricts atrazine', () => {
    expect(findProhibitedProducts('Furadan and gramoxone').map((m) => m.product.activeIngredient)).toEqual(['paraquat', 'carbofuran']);
    expect(findProhibitedProducts('paraquatic plants')).toEqual([]);
    expect(validateAgainstStandard('maize_gap_v1', [], ['Atrazine'], 0).violations).toContain('Restricted/banned agrochemical used: Atrazine');
  });
});
