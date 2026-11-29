import { describe, expect, it } from 'vitest';
import { assembleGroundedEvidencePackage } from '../memory-rag/evidence-assembler';
import { buildGroundedPrompt } from './prompt-builder';
import type {
  CropIdentityDomainData,
  DomainContextSection,
  EquipmentTelemetryDomainData,
  FarmContextDomain,
  LiveFarmContextSnapshot,
} from '../farm-context/types';

// Audit PR-6a: equipment (LFC domain 13) and planned inputs / notes on operations reach the prompt
// as untrusted, farmer-recorded evidence.

const FARM_ID = '22222222-2222-4222-8222-222222222222';

function section<T>(domain: FarmContextDomain, data: T | null, status: DomainContextSection<T>['status'] = 'ok'): DomainContextSection<T> {
  return { domain, status, data, sourceRefs: [], conflicts: [], missingFields: [], validationIssues: [] };
}

function empty<T>(domain: FarmContextDomain): DomainContextSection<T> {
  return { domain, status: 'empty', data: null, sourceRefs: [], conflicts: [], missingFields: [], validationIssues: [] };
}

function snapshot(domains: Partial<LiveFarmContextSnapshot['domains']>): LiveFarmContextSnapshot {
  return {
    farmId: FARM_ID, farmName: 'Farm', farmZone: null, farmState: 'Oyo', farmLga: null,
    farmQueryStatus: 'ok', plotsQueryStatus: 'ok', coreQueryErrors: [], retrievedAt: '2026-11-29T06:00:00Z', scope: 'farm',
    domains: {
      soil_chemistry_and_nutrients: empty('soil_chemistry_and_nutrients'),
      soil_moisture_and_irrigation: empty('soil_moisture_and_irrigation'),
      crop_identity_variety_and_stage: empty('crop_identity_variety_and_stage'),
      weather_and_environment: empty('weather_and_environment'),
      farm_inventory_and_stock: empty('farm_inventory_and_stock'),
      financial_and_marketplace_records: empty('financial_and_marketplace_records'),
      equipment_and_iot_telemetry: empty('equipment_and_iot_telemetry'),
      farmer_observations_and_scouting: empty('farmer_observations_and_scouting'),
      ...domains,
    },
    auditContextRefs: [{ source: 'farms', record_id: FARM_ID, observed_at: '2026-11-29T06:00:00Z' }],
    conflicts: [], missingInformation: [], validationIssues: [],
    memoryExtension: { available: false, reason: 'batch_03_2_pending', farmScopeItems: [], profileScopeItems: [] },
  };
}

function promptFor(s: LiveFarmContextSnapshot): string {
  const pkg = assembleGroundedEvidencePackage({ liveFarmContext: s, memories: [], publishedStandards: [], assembledAt: '2026-11-29T06:00:00Z' });
  return buildGroundedPrompt('Should I spray today?', { farmerId: 'u1', cropId: 'maize' }, 'en', pkg).userPrompt;
}

const equipment: EquipmentTelemetryDomainData = {
  machinery: [],
  validSensorReadingsCount: 0,
  excludedFaultyReadingsCount: 0,
  equipmentAssets: [
    { equipmentId: 'e1', name: 'Knapsack sprayer 16L', category: 'knapsack_sprayer', quantity: 1, condition: 'needs_repair', needsAttention: true, state: 'unverified_provisional' },
    { equipmentId: 'e2', name: 'Gloves', category: 'ppe', quantity: 4, condition: 'good', needsAttention: false, state: 'unverified_provisional' },
  ],
};

describe('equipment and operation inputs in the prompt', () => {
  it('lists recorded equipment as untrusted evidence, without ids', () => {
    const p = promptFor(snapshot({ equipment_and_iot_telemetry: section('equipment_and_iot_telemetry', equipment) }));
    expect(p).toContain('<untrusted_evidence_json type="farm_equipment">');
    expect(p).toContain('Knapsack sprayer 16L');
    expect(p).toContain('"needsAttention":true');
    expect(p).not.toContain('"e1"');
  });

  it('says equipment is unknown, not absent, when the domain failed', () => {
    const p = promptFor(snapshot({ equipment_and_iot_telemetry: section<EquipmentTelemetryDomainData>('equipment_and_iot_telemetry', null, 'error') }));
    expect(p).toContain('Farm Equipment: UNAVAILABLE');
    expect(p).not.toContain('type="farm_equipment"');
  });

  it('adds no equipment section when none is recorded', () => {
    const p = promptFor(snapshot({ equipment_and_iot_telemetry: section('equipment_and_iot_telemetry', { ...equipment, equipmentAssets: [] }) }));
    expect(p).not.toContain('Farm Equipment');
  });

  it('shows planned inputs as planned, not applied, and carries the farmer note', () => {
    const crop: CropIdentityDomainData = {
      activeCycles: [],
      fallbackPlotCrops: [],
      operationsQueryStatus: 'ok',
      recentOperations: [
        {
          operationId: 'o1', cycleId: 'c1', name: 'Top dressing', operationType: 'fertiliser', stage: 'V6', status: 'pending',
          scheduledDate: '2026-11-30', completedDate: null,
          plannedInputs: [{ name: 'Urea', quantity: 2, unit: 'bags' }],
          notes: 'Wait for rain first',
          state: 'unverified_provisional',
        },
      ],
    } as unknown as CropIdentityDomainData;
    const p = promptFor(snapshot({ crop_identity_variety_and_stage: section('crop_identity_variety_and_stage', crop) }));
    expect(p).toContain('"plannedInputs"');
    expect(p).toContain('planned_not_confirmed_applied');
    expect(p).toContain('Wait for rain first');
  });

  // Audit PR-6b (decision D5): stock recorded as used on an operation.
  const withApplied = (status: 'ok' | 'error'): CropIdentityDomainData =>
    ({
      activeCycles: [],
      fallbackPlotCrops: [],
      operationsQueryStatus: 'ok',
      appliedInputsQueryStatus: status,
      recentOperations: [
        {
          operationId: 'o1', cycleId: 'c1', name: 'Basal NPK', operationType: 'fertiliser', stage: 'V2', status: 'completed',
          scheduledDate: '2026-11-20', completedDate: '2026-11-21',
          plannedInputs: [{ name: 'NPK 15-15-15', quantity: 4, unit: 'bags' }],
          ...(status === 'ok' ? { appliedInputs: [{ inventoryId: 'inv-secret-id', name: 'NPK 15-15-15', quantity: 3, unit: 'bags' }] } : {}),
          state: 'unverified_provisional',
        },
      ],
    }) as unknown as CropIdentityDomainData;

  it('shows recorded use from stock apart from the plan, without stock ids', () => {
    const p = promptFor(snapshot({ crop_identity_variety_and_stage: section('crop_identity_variety_and_stage', withApplied('ok')) }));
    expect(p).toContain('"appliedInputs"');
    expect(p).toContain('recorded_used_from_farm_stock');
    expect(p).toContain('"quantity":3');
    expect(p).not.toContain('inv-secret-id');
    expect(p).not.toContain('Inputs Recorded As Used: UNAVAILABLE');
  });

  it('says recorded use is unknown when it could not be read', () => {
    const p = promptFor(snapshot({ crop_identity_variety_and_stage: section('crop_identity_variety_and_stage', withApplied('error'), 'partial') }));
    expect(p).toContain('Inputs Recorded As Used: UNAVAILABLE');
    expect(p).not.toContain('recorded_used_from_farm_stock');
  });
});
