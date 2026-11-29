// Kept out of the route file: Next.js route modules may only export handlers and route config.

/**
 * blocked: a guardrail changed the answer. fallback: the rule engine answered, or a provider that was
 * actually called failed before another one answered. completed: the first configured provider answered.
 * Providers with no key are not failures (audit 26 Nov: 0 of 17 Prod rows were "completed").
 */
export function classifyExecutionOutcome(result: {
  passedSafetyGuardrail: boolean;
  providerUsed: string;
  providerErrors: string[];
}): "blocked" | "fallback" | "completed" {
  if (!result.passedSafetyGuardrail) return "blocked";
  if (result.providerUsed === "rule-engine" || result.providerErrors.length > 0) return "fallback";
  return "completed";
}
