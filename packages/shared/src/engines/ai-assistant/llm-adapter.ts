import type { FarmerContext, GroundedPrompt, GuardrailCheckResult, GroundedKnowledgeSnippet } from './types';
import type { AppLanguage } from '../../roles';
import type { GroundedEvidencePackage } from '../memory-rag/types';
import type { AgriculturalRecommendationStatus, FertiliserRecommendation } from '../inputs/types';
import type { VerifiedAgronomicFarmContext } from './verified-farm-context';
import { buildGroundedPrompt } from './prompt-builder';
import { subjectClarificationQuestion, type SubjectAmbiguity } from './subject-ambiguity';
import { checkChemicalSafetyGuardrails } from './chemical-guardrail';
import {
  buildHerbicideRestrictedMessage,
  buildPesticideDoseBlockMessage,
  buildWeedManagementGuidance,
  classifyFawQuery,
  fawLeadLine,
  fawScoutingGuidance,
  hasYieldEstimate,
  namedHerbicides,
  pesticideDoseContext,
  yieldEstimateNotice,
  type YieldEstimateLabel,
} from './crop-protection';
import { findProhibitedProducts } from './product-safety-register';
import {
  buildAmbiguousQueryClarification,
  buildSafeNonNumericalFertiliserGuidance,
  detectFertiliserIntent,
  validateAssistantNumericalOutput,
} from './fertiliser-safety';

export type AiProvider = 'claude' | 'gemini' | 'openai' | 'rule-engine';
export type AiLlmProvider = Exclude<AiProvider, 'rule-engine'>;

export const DEFAULT_CLAUDE_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5'];

/** Gemini first, then Claude, then OpenAI (owner decision, 26 Nov 2026). Override per request with `providerOrder`. */
export const DEFAULT_AI_PROVIDER_ORDER: readonly AiLlmProvider[] = ['gemini', 'claude', 'openai'];

/** Below this much time left before the overall deadline, a provider is not started. */
const MIN_ATTEMPT_MS = 1000;

/**
 * Turns a configured order (e.g. "claude, gemini") into a full order: unknown names and repeats are
 * dropped and any provider left out is appended in default order, so no configured key is ever ignored.
 */
export function normaliseProviderOrder(order: readonly string[] | string | undefined | null): AiLlmProvider[] {
  const raw = typeof order === 'string' ? order.split(',') : (order ?? []);
  const out: AiLlmProvider[] = [];
  for (const item of raw) {
    const p = String(item).trim().toLowerCase();
    if ((p === 'claude' || p === 'gemini' || p === 'openai') && !out.includes(p)) out.push(p);
  }
  for (const p of DEFAULT_AI_PROVIDER_ORDER) if (!out.includes(p)) out.push(p);
  return out;
}

export interface GroundedAiAssistantRequest {
  query: string;
  context: FarmerContext;
  groundedEvidence?: GroundedEvidencePackage | null;
  language?: AppLanguage | 'pcm';
  imageBase64?: string;
  imageMimeType?: string;
  /** Anthropic (Claude) API key. */
  anthropicApiKey?: string;
  /** Claude models, best first (defaults: claude-sonnet-5-5, then claude-haiku-5-5). */
  claudeModels?: string[];
  geminiApiKey?: string;
  openaiApiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  /** Per-call timeout. Each call also stops at the overall deadline, whichever comes first. */
  timeoutMs?: number;
  /** Order to try the providers in (default Gemini, Claude, OpenAI). Providers without a key are skipped. */
  providerOrder?: readonly AiLlmProvider[];
  /** One overall budget for all provider attempts together, so the route can never run past its limit. */
  deadlineMs?: number;
  /** Validated deterministic engine calculation, if one was run for this request (Batch 04.0-H). */
  approvedFertiliserCalculation?: FertiliserRecommendation | null;
  /** Trusted server-verified farm/plot/zone/crop-cycle context (Batch 04.0-H Revision 5). */
  verifiedFarmContext?: VerifiedAgronomicFarmContext | null;
  /**
   * Batch 03.4 (LFC-AC-04): set by the server when several active crop cycles match and none was
   * selected. The crop, stage and cycle are then withheld from the prompt and the rule engine, and
   * the answer asks the farmer which cycle is meant instead of guessing.
   */
  subjectAmbiguity?: SubjectAmbiguity | null;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

interface ModelReply {
  text: string;
  usage: TokenUsage | null;
}

function tokenUsage(input: unknown, output: unknown): TokenUsage | null {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
  const i = n(input);
  const o = n(output);
  return i === null && o === null ? null : { inputTokens: i ?? 0, outputTokens: o ?? 0 };
}

export interface GroundedAiAssistantResponse {
  answer: string;
  language: AppLanguage | 'pcm';
  providerUsed: AiProvider;
  /** The exact model that answered (empty for the rule engine). */
  modelUsed: string;
  /** Tokens the answering model reported (null for the rule engine or when the provider sent none). */
  tokenUsage: TokenUsage | null;
  /** Model calls made for this answer, including failed ones. */
  modelAttempts: number;
  /**
   * Why a provider that was actually called failed, or why one with a key was not started (overall
   * deadline). For server logs only; never shown to farmers. A provider with no key is NOT listed
   * here (see `providersSkipped`), so an answer from the first configured provider has none.
   */
  providerErrors: string[];
  /** Providers not tried because no key is configured. */
  providersSkipped: AiLlmProvider[];
  passedSafetyGuardrail: boolean;
  bannedChemicalsDetected: string[];
  approvedChemicalsDetected: string[];
  safetyAppendices: string[];
  sources: GroundedKnowledgeSnippet[];
  /** Batch 04.0-H recommendation contract status. */
  recommendationStatus: AgriculturalRecommendationStatus;
  /** True when server-side numeric validator blocked an unsupported numerical fertiliser prescription. */
  numericGuardrailBlocked: boolean;
  numericGuardrailReasonCode: string | null;
  /** A.2: the answer named a herbicide and was replaced by weed guidance. */
  herbicideRestricted: boolean;
  /** A.6: set when the answer carries a labelled yield estimate. */
  yieldEstimateLabel: YieldEstimateLabel | null;
  /** Present when the question could refer to more than one active crop cycle (LFC-AC-04). */
  subjectAmbiguity?: SubjectAmbiguity;
}

/**
 * Deterministic agronomic advisor responses grounded in South-West Nigeria GAP standards (IITA & NIHORT).
 * Used when offline, during network timeouts, or when LLM API keys are unavailable.
 */
export function generateAgronomicAdvisorAnswer(
  query: string,
  context: FarmerContext,
  lang: AppLanguage | 'pcm'
): string {
  const q = query.toLowerCase();

  // 1. Explicit check if user asks about a prohibited product, by ingredient or brand (A.4).
  // The guardrail then turns this into the SAFETY BLOCK with the reason for each product.
  const prohibited = findProhibitedProducts(query);
  if (prohibited.length > 0) {
    const names = prohibited.map((m) => m.product.displayName).join(', ');
    return `WARNING: ${names} is treated as prohibited for agricultural use in Nigeria. Do not buy or use it. For weed and pest problems in ${context.cropId || 'your crop'}, ask an agricultural extension officer about safe, approved methods.`;
  }

  // 2. Fall Armyworm (FAW) on Maize (non-numerical label-directed guidance)
  const faw = classifyFawQuery(query, context.cropId);
  if (faw === 'unclear') return fawScoutingGuidance(lang);
  if (faw === 'named' || faw === 'consistent') {
    const lead = fawLeadLine(faw, lang);
    if (lang === 'yo') {
      return `${lead}

Fun iṣakoso Kokoro Armyworm (Fall Armyworm) lori oko Àgbàdo rẹ:
1. Ṣayẹwo aarin ewe àgbàdo (whorl) ni kutukutu owurọ fun idọti kokoro (frass).
2. Lo oogun ti NAFDAC fọwọsi gẹgẹbi Emamectin Benzoate (Ampligo / Proclaim) ni ibamu pẹlu itọsọna iwọn lilo lori aami ọja (product label) ati itọsọna alamọran ogbin.
3. Fọ́n oogun naa taara sinu iho aarin ewe (funnel) nibi ti kokoro naa fi pamọ si.
4. Pa ofin NAFDAC mọ: Tẹle akoko idaduro ṣaaju ikore (PHI) ati akoko idaduro wiwọle (REI) lori aami oogun ki o si wọ aṣọ aabo (PPE).`;
    }
    if (lang === 'pcm') {
      return `${lead}

To stop Fall Armyworm from destroying your Maize:
1. Check inside the maize leaf funnel early morning for their dirt and holes.
2. Spray NAFDAC-approved Emamectin benzoate (Ampligo or Proclaim) strictly following the product label rate and extension guidance.
3. Target the spray direct inside the center of the maize leaf where the caterpillar dey hide.
4. Obey NAFDAC rule: Follow the Pre-Harvest Interval (PHI) and Restricted-Entry Interval (REI) printed on the product label and wear full PPE.`;
    }
    return `${lead}

To manage Fall Armyworm (Spodoptera frugiperda) on your Maize crop:
1. Scouting: Inspect the leaf whorls (funnels) twice weekly in early morning for sawdust-like frass and windowpane feeding signs.
2. Approved Treatment: Apply a NAFDAC-registered Emamectin Benzoate product (e.g. Ampligo or Proclaim) strictly following the manufacturer label rate and local extension guidance.
3. Application Technique: Direct the spray nozzle directly into the central whorl of each maize plant where larvae conceal themselves.
4. Safety & Intervals: Follow the Pre-Harvest Interval (PHI) and Restricted-Entry Interval (REI) printed on the product label and always wear full personal protective equipment (PPE).`;
  }

  // 3. Fertiliser questions & ambiguous multilingual quantity queries (Batch 04.0-H: ADR-020)
  // NEVER emit hardcoded NPK/urea numerical rates, and NEVER false-trigger on Yoruba `iye`.
  const intent = detectFertiliserIntent(query);
  if (intent.intent === 'fertiliser') {
    return buildSafeNonNumericalFertiliserGuidance({
      cropId: context.cropId,
      language: lang,
      reasonCode: context.cropId ? 'deterministic_calculation_required' : 'crop_not_identified',
    });
  }
  if (intent.intent === 'ambiguous_quantity') {
    return buildAmbiguousQueryClarification(lang);
  }

  // 4. Weeding: crop-specific non-chemical guidance; no herbicide is named for any crop (A.2).
  if (q.includes('weed') || q.includes('koriko') || q.includes('herbicide') || q.includes('clearing')) {
    return buildWeedManagementGuidance(context.cropId, lang);
  }

  // 5. Default grounded GAP advice (NEVER invent an agro-ecological zone when context.zone is missing)
  const zoneLabelYo = context.zone ? context.zone : 'A ko ti fi idi agbegbe oju-ọjọ oko rẹ mulẹ (jọwọ jẹrisi agbegbe oko rẹ)';
  const zoneLabelPcm = context.zone ? context.zone : 'Farm agro-ecological zone never confirm yet (please confirm your farm zone)';
  const zoneLabelEn = context.zone ? context.zone : 'Not yet verified (please confirm your farm agro-ecological zone before site-specific prescriptions)';

  if (lang === 'yo') {
    return `Imọran Ogbin IITA/NIHORT fun ${context.cropId || 'ohun ogbin rẹ'}:
- Agbegbe oju-ọjọ (Zone): ${zoneLabelYo}.
- Rii daju pe o gbin irugbin ti o ni iwe-ẹri (certified seed/seedlings) lati yago fun arun.
- Tẹle ilana aaye gbigbin ti o peye ki o si ṣe idanwo ilẹ (soil test) lati mọ eto ajilẹ to yẹ.
- Kan si alamọran oko (Field Agent) CultivaNode fun atilẹyin afikun.`;
  }

  if (lang === 'pcm') {
    return `General IITA/NIHORT agricultural guidance for your ${context.cropId || 'crop'}:
- Agro-ecological Zone: ${zoneLabelPcm}.
- Always buy certified seeds and clean planting materials make disease no enter your farm.
- Follow proper spacing and test your soil for lab before applying any fertiliser rate.
- Talk to your CultivaNode Field Agent if you need tractor or spraying services.`;
  }

  return `General GAP Agronomic Guidance for ${context.cropId || 'your crop'}:
- Agro-Ecological Zone: ${zoneLabelEn}.
- Certified Planting Material: Use high-yielding, disease-resistant varieties vetted by IITA/NIHORT.
- Timely Operations: Follow your operations schedule for land preparation, soil-tested nutrient management, and pest scouting.
- Need mechanization? You can directly book tractors, ridgers, or spraying providers through your CultivaNode dashboard.`;
}

/**
 * Calls the Anthropic Messages API (Claude) with optional image input.
 */
async function callClaude(
  prompt: GroundedPrompt,
  imageBase64: string | undefined,
  mimeType: string,
  apiKey: string,
  model: string,
  timeoutMs: number
): Promise<ModelReply> {
  const content: Array<Record<string, unknown>> = [];
  if (imageBase64) {
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: mimeType || 'image/jpeg', data: imageBase64.replace(/^data:[^;]+;base64,/, '') },
    });
  }
  content.push({ type: 'text', text: prompt.userPrompt });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: 1500,
        // No temperature: current Claude models reject it.
        system: prompt.systemPrompt,
        messages: [{ role: 'user', content }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Claude ${model} error status ${res.status}: ${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const answer = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    if (!answer.trim()) throw new Error(`Empty response from Claude ${model}`);
    return { text: answer.trim(), usage: tokenUsage(data.usage?.input_tokens, data.usage?.output_tokens) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls Google Gemini REST API with optional multimodal image support.
 */
async function callGemini(
  prompt: GroundedPrompt,
  imageBase64: string | undefined,
  mimeType: string,
  apiKey: string,
  model: string,
  timeoutMs: number
): Promise<ModelReply> {
  // The key goes in a header, not the URL, so it never lands in request logs.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
    { text: `${prompt.systemPrompt}\n\n${prompt.userPrompt}` }
  ];

  if (imageBase64) {
    const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
    parts.push({
      inlineData: {
        mimeType: mimeType || 'image/jpeg',
        data: cleanBase64,
      },
    });
  }

  const payload = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2048,
      // Gemini 2.5 models "think" before answering and that counts against the output budget; without this a
      // long answer can come back empty. Advice answers don't need it.
      ...(model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API error status ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = await res.json() as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };

    const answer = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    if (!answer) throw new Error('Empty response from Gemini');
    return { text: answer.trim(), usage: tokenUsage(data.usageMetadata?.promptTokenCount, data.usageMetadata?.candidatesTokenCount) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls OpenAI Chat Completions REST API with optional multimodal vision support.
 */
async function callOpenAI(
  prompt: GroundedPrompt,
  imageBase64: string | undefined,
  mimeType: string,
  apiKey: string,
  model: string,
  timeoutMs: number
): Promise<ModelReply> {
  const url = 'https://api.openai.com/v1/chat/completions';

  const userContent: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
    { type: 'text', text: prompt.userPrompt }
  ];

  if (imageBase64) {
    const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
    const dataUri = `data:${mimeType || 'image/jpeg'};base64,${cleanBase64}`;
    userContent.push({
      type: 'image_url',
      image_url: { url: dataUri },
    });
  }

  const payload = {
    model: model || 'gpt-4o-mini',
    messages: [
      { role: 'system', content: prompt.systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.2,
    max_tokens: 1200,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI API error status ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = await res.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const answer = data.choices?.[0]?.message?.content;
    if (!answer) throw new Error('Empty response from OpenAI');
    return { text: answer.trim(), usage: tokenUsage(data.usage?.prompt_tokens, data.usage?.completion_tokens) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Orchestrates grounded AI generation: the configured provider order (default Gemini -> Claude
 * (Sonnet, then Haiku) -> OpenAI), then the rule engine, all within one overall deadline.
 * Enforces mandatory NAFDAC chemical safety guardrails on the final generated text.
 */
export async function askGroundedAiAssistant(
  params: GroundedAiAssistantRequest
): Promise<GroundedAiAssistantResponse> {
  const lang = params.language ?? 'en';
  const timeoutMs = params.timeoutMs ?? 20000;
  const mimeType = params.imageMimeType ?? 'image/jpeg';

  const ambiguity = params.subjectAmbiguity && params.subjectAmbiguity.candidates.length > 1 ? params.subjectAmbiguity : null;
  // Never let a crop, stage or cycle stand in for a choice the farmer has not made.
  const context: FarmerContext = ambiguity
    ? { ...params.context, cropId: '', stageName: undefined, daysAfterPlanting: undefined, cycleId: undefined }
    : params.context;
  const verifiedFarmContext = ambiguity ? null : (params.verifiedFarmContext ?? null);

  const groundedPrompt = buildGroundedPrompt(params.query, context, lang, params.groundedEvidence, {
    subjectAmbiguity: ambiguity,
  });

  let rawAnswer = '';
  let providerUsed: AiProvider = 'rule-engine';
  let modelUsed = '';
  let usage: TokenUsage | null = null;
  let attemptsMade = 0;
  const providerErrors: string[] = [];
  const reason = (e: unknown) => (e instanceof Error ? (e.name === 'AbortError' ? 'timeout' : e.message) : 'unknown').slice(0, 160);
  const deadlineAt = params.deadlineMs && params.deadlineMs > 0 ? Date.now() + params.deadlineMs : Number.POSITIVE_INFINITY;

  const keys: Record<AiLlmProvider, string | undefined> = {
    claude: params.anthropicApiKey,
    gemini: params.geminiApiKey,
    openai: params.openaiApiKey,
  };
  const attempts: Record<AiLlmProvider, Array<{ model: string; run: (model: string, ms: number) => Promise<ModelReply> }>> = {
    claude: (params.claudeModels?.length ? params.claudeModels : DEFAULT_CLAUDE_MODELS).map((model) => ({
      model,
      run: (m: string, ms: number) => callClaude(groundedPrompt, params.imageBase64, mimeType, params.anthropicApiKey!, m, ms),
    })),
    gemini: [{
      model: params.primaryModel || 'gemini-flash-latest',
      run: (m: string, ms: number) => callGemini(groundedPrompt, params.imageBase64, mimeType, params.geminiApiKey!, m, ms),
    }],
    openai: [{
      model: params.fallbackModel || 'gpt-4o-mini',
      run: (m: string, ms: number) => callOpenAI(groundedPrompt, params.imageBase64, mimeType, params.openaiApiKey!, m, ms),
    }],
  };

  // 1-3. LLM providers in the configured order. A provider with no key is skipped, not an error.
  const order = normaliseProviderOrder(params.providerOrder ?? DEFAULT_AI_PROVIDER_ORDER);
  const providersSkipped = order.filter((p) => !keys[p]);
  outer: for (const provider of order) {
    if (!keys[provider]) continue;
    for (const { model, run } of attempts[provider]) {
      const remaining = deadlineAt - Date.now();
      if (remaining < MIN_ATTEMPT_MS) {
        providerErrors.push(`${provider} ${model}: not started, overall deadline reached`);
        continue;
      }
      attemptsMade += 1;
      try {
        const reply = await run(model, Math.min(timeoutMs, remaining));
        rawAnswer = reply.text;
        usage = reply.usage;
        providerUsed = provider;
        modelUsed = model;
        break outer;
      } catch (e) {
        providerErrors.push(`${provider} ${model}: ${reason(e)}`);
        rawAnswer = '';
      }
    }
  }

  // 4. Fallback to deterministic agronomic advisor
  if (!rawAnswer) {
    rawAnswer = generateAgronomicAdvisorAnswer(params.query, context, lang);
    if (ambiguity) rawAnswer = `${subjectClarificationQuestion(ambiguity, lang)}\n\n${rawAnswer}`;
    providerUsed = 'rule-engine';
  }

  // 5. Pass output through mandatory NAFDAC chemical safety guardrails
  const guardrailResult: GuardrailCheckResult = checkChemicalSafetyGuardrails(rawAnswer);

  // 6. Pass output through server-side numerical application validator (Batch 04.0-H Revision 5).
  // Only `params.verifiedFarmContext` (server-resolved RLS farm/plot/crop-cycle context) may
  // authorise numerical validation; client-supplied context assertions never substitute for it.
  const numericValidation = validateAssistantNumericalOutput(guardrailResult.sanitizedResponseText, {
    cropId: verifiedFarmContext?.cropId ?? context.cropId,
    farmId: verifiedFarmContext?.farmId ?? context.farmId ?? null,
    plotId: verifiedFarmContext?.plotId ?? context.plotId ?? null,
    requestId: context.requestId ?? null,
    zone: verifiedFarmContext?.zone ?? null,
    growthStage: verifiedFarmContext?.growthStage ?? null,
    verifiedFarmContext: verifiedFarmContext ?? null,
    language: lang,
    approvedCalculation: params.approvedFertiliserCalculation ?? null,
    verifiedSourceQuote: null,
  });

  const cropForChecks = verifiedFarmContext?.cropId ?? context.cropId ?? null;
  let finalPassed = guardrailResult.passed && numericValidation.passed;
  let finalAnswer = guardrailResult.passed ? numericValidation.sanitizedText : guardrailResult.sanitizedResponseText;
  let numericReasonCode = numericValidation.reasonCode;
  let herbicideRestricted = false;
  let yieldEstimateLabel: YieldEstimateLabel | null = null;

  if (guardrailResult.passed && !numericValidation.passed) {
    // A.3: a blocked pesticide dose gets pesticide wording, never the fertiliser / soil-test message.
    const pesticide = pesticideDoseContext(params.query, rawAnswer, cropForChecks);
    if (pesticide.pesticide) {
      finalAnswer = buildPesticideDoseBlockMessage(pesticide.reason, pesticide.product, cropForChecks, lang);
      numericReasonCode = `pesticide_${pesticide.reason}`;
    }
  } else if (finalPassed && namedHerbicides(rawAnswer).length > 0) {
    // A.2: no herbicide is named until its Nigerian registration and crop label are verified.
    finalAnswer = buildHerbicideRestrictedMessage(cropForChecks, lang);
    finalPassed = false;
    herbicideRestricted = true;
  } else if (finalPassed && hasYieldEstimate(finalAnswer)) {
    // A.6: show the yield range, labelled. Model text has no traceable source, so it is illustrative.
    yieldEstimateLabel = 'illustrative';
    finalAnswer = `${finalAnswer}\n\n${yieldEstimateNotice(yieldEstimateLabel, lang)}`;
  }

  return {
    answer: finalAnswer,
    language: lang,
    providerUsed,
    modelUsed,
    tokenUsage: usage,
    modelAttempts: Math.max(attemptsMade, 1),
    providerErrors,
    providersSkipped,
    passedSafetyGuardrail: finalPassed,
    bannedChemicalsDetected: guardrailResult.bannedChemicalsDetected,
    approvedChemicalsDetected: guardrailResult.approvedChemicalsDetected,
    safetyAppendices: guardrailResult.safetyAppendices,
    sources: groundedPrompt.contextSources,
    recommendationStatus: numericValidation.recommendationStatus,
    numericGuardrailBlocked: !numericValidation.passed,
    numericGuardrailReasonCode: numericReasonCode,
    herbicideRestricted,
    yieldEstimateLabel,
    ...(ambiguity ? { subjectAmbiguity: ambiguity } : {}),
  };
}
