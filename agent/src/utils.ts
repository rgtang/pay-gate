/**
 * utils.ts — shared resilience helpers for all external calls
 *
 * withRetry: 1 retry with 1 s + jitter delay, contextual warn on failure.
 * No new npm dependencies — pure Node built-ins.
 */

/** Pause execution for exactly ms milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Returns baseMs plus 0–500 ms of random jitter to avoid thundering-herd. */
export function jitter(baseMs: number): number {
  return baseMs + Math.floor(Math.random() * 500);
}

/**
 * Detects HTTP 429 / rate-limit errors from multiple sources:
 * – OpenAI SDK APIError  (.status === 429)
 * – Plain fetch + manual throw (err.message contains '429')
 * – Common RPC provider wording ('rate limit', 'too many requests')
 */
export function is429(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if ('status' in err && (err as { status: unknown }).status === 429) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return msg.includes('429') || msg.includes('rate limit') || msg.includes('too many requests');
  }
  return false;
}

/**
 * Calls fn() up to 2 times (1 original + 1 retry).
 *
 * Behaviour:
 * – 429 detected → calls on429() (set your backoff timer there), logs warn, returns null immediately.
 * – Other error on attempt 1 → logs warn, waits ~1 s + jitter, retries.
 * – Other error on attempt 2 → logs warn with full context, returns null.
 * – Never throws; the caller always gets T | null.
 *
 * @param label  Short module tag shown in logs, e.g. 'llm', 'x402', 'receipt'
 * @param ctx    Human-readable context appended to warn lines (URL, model, etc.)
 * @param fn     The async operation to attempt
 * @param on429  Optional callback invoked before returning null on 429
 */
export async function withRetry<T>(
  label: string,
  ctx: string,
  fn: () => Promise<T>,
  on429?: () => void,
): Promise<T | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);

      if (is429(err)) {
        on429?.();
        console.warn(`[${label}] 429 Too Many Requests (${ctx}) — backing off, skipping round`);
        return null;
      }

      if (attempt === 2) {
        console.warn(
          `[${label}] failed after 2 attempts (${ctx}) — skipping round. Last error: ${msg}`,
        );
        return null;
      }

      const delayMs = jitter(1_000);
      console.warn(
        `[${label}] attempt 1/2 failed (${ctx}) — retrying in ${delayMs} ms. Error: ${msg}`,
      );
      await sleep(delayMs);
    }
  }

  // Unreachable — keeps TypeScript happy
  return null;
}

/** How long to back off after a 429 (5 minutes). */
export const RATE_LIMIT_BACKOFF_MS = 5 * 60 * 1_000;

/**
 * Minimum recommended polling interval for public / free-tier external APIs
 * (Polymarket, public RPC nodes, etc.).  The agent loop should not call these
 * more often than once per minute.
 */
export const MIN_POLL_INTERVAL_MS = 60 * 1_000;
