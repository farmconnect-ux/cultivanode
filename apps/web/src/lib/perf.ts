// Fix prompt 16: timing logs for the slow paths farmers reported (sign-in code check, onboarding
// finish, saves, list refresh). One JSON line per span, event "perf", readable in Vercel logs:
//   {"level":"info","event":"perf","span":"account.load","ms":143,...}
// p50/p95 per span come from those lines (see scripts/perf/README.md). Nothing personal is logged.
import { logger } from "@/lib/logger";

/** Spans slower than this are logged at warn, so they stand out in the logs. */
export const SLOW_MS = 1500;

/** Time an async step and log it. The result (or error) passes through unchanged. */
export async function timed<T>(span: string, fn: () => Promise<T>, extra?: Record<string, string | number | boolean>): Promise<T> {
  const t0 = performance.now();
  let ok = true;
  try {
    return await fn();
  } catch (e) {
    ok = false;
    throw e;
  } finally {
    const ms = Math.round(performance.now() - t0);
    (ms >= SLOW_MS ? logger.warn : logger.info)("perf", { span, ms, ok, ...extra });
  }
}
