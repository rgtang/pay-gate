/**
 * index.ts — pay-gate agent main loop
 *
 * Each iteration:
 *   1. Fetch payment signal (mock endpoint for now)
 *   2. Ask LLM for a structured decision (Function Calling)
 *   3. If action === 'pay': call x402-gated endpoint
 *   4. Issue on-chain receipt (stub until Day 2)
 *   5. Send alert (console.log stub until Day 4)
 */

import 'dotenv/config';
import { createServer } from 'node:http';
import { getPaymentDecision, type PaymentSignal } from './llm.js';
import { callPaidEndpoint } from './x402.js';
import { issueReceipt } from './receipt.js';
import { sendTGAlert, setupCommands, botState } from './notify.js';
import { MIN_POLL_INTERVAL_MS } from './utils.js';

// ─── Process-level safety net ─────────────────────────────────────────────────
// Belt-and-suspenders: each module already handles its own errors, but these
// catch anything that somehow escapes, ensuring the process never silently dies.
process.on('uncaughtException', (err) => {
  console.error('[agent] uncaughtException (should not happen — check module error handling):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[agent] unhandledRejection (should not happen — check module error handling):', reason);
});

// ─── Configuration ────────────────────────────────────────────────────────────
const LOOP_INTERVAL_MS =
  parseInt(process.env.LOOP_INTERVAL_SEC ?? '30', 10) * 1000;

const MOCK_ENDPOINT =
  process.env.X402_TARGET_URL ?? 'http://localhost:3001/paid-mock';

// Warn (not error) if the loop is faster than the recommended minimum for
// rate-limited external APIs. Safe to ignore while fetchSignal() is a stub.
if (LOOP_INTERVAL_MS < MIN_POLL_INTERVAL_MS) {
  console.warn(
    `[agent] LOOP_INTERVAL_SEC=${LOOP_INTERVAL_MS / 1000}s is below the 60 s minimum ` +
    `recommended for rate-limited external APIs (Polymarket, public RPC, etc.). ` +
    `Set LOOP_INTERVAL_SEC=60 or higher before connecting a real data feed.`,
  );
}

// ─── Signal source (Day 1 stub) ───────────────────────────────────────────────
// Day 3: replace with a real market data feed or x402-gated API.
// The try/catch here means future HTTP failures are handled uniformly and logged.
async function fetchSignal(): Promise<PaymentSignal | null> {
  try {
    // TODO (Day 3): real HTTP fetch — wrap with withRetry() from utils.ts
    return {
      asset: 'ETH',
      price: 3_420.5,
      volume24h: 14_800_000_000,
      sentiment: 'bullish',
    };
  } catch (err) {
    console.warn('[signal] failed to fetch signal — skipping round:', err);
    return null;
  }
}

// ─── Main loop iteration ──────────────────────────────────────────────────────
async function runOnce(): Promise<void> {
  console.log('\n[agent] ─── new iteration ───────────────────────────────');

  try {
    // 1. Signal
    const signal = await fetchSignal();
    if (!signal) return;
    console.log('[agent] signal:', signal);

    // 2. LLM decision
    const decision = await getPaymentDecision(signal);
    if (!decision) {
      console.warn('[agent] no decision from LLM — skipping iteration');
      return;
    }
    console.log('[agent] decision:', decision);

    // Track every decision (pay or skip).
    botState.totalDecisions++;

    if (decision.action !== 'pay') {
      console.log(`[agent] action=skip — reason: ${decision.reason}`);
      return;
    }

    // 3. x402 payment call
    const payResult = await callPaidEndpoint(MOCK_ENDPOINT);
    console.log('[agent] payment result:', payResult);

    if (!payResult.success) {
      console.warn('[agent] payment call failed — skipping receipt and notify');
      return;
    }

    // 4. On-chain receipt
    // payee = the address we paid (the endpoint provider). For the mock we don't
    // have a real recipient address, so use PAYEE_ADDRESS from .env or the zero
    // address; the human-readable endpoint goes into the memo.
    const payee = (process.env.PAYEE_ADDRESS ??
      '0x0000000000000000000000000000000000000000') as `0x${string}`;

    const txHash = await issueReceipt(
      payee,
      Math.round(decision.suggestedAmount),   // amount in USDC base units (6 decimals)
      `${MOCK_ENDPOINT} — ${decision.reason}`.slice(0, 100), // memo
    );

    // 5. Notify + update botState
    botState.alertsTriggered++;
    if (txHash) {
      botState.lastTxUrl = `https://sepolia.basescan.org/tx/${txHash}`;
    }

    await sendTGAlert(
      `*pay-gate* decision: \`${decision.action}\`\n` +
        `Asset: ${signal.asset} @ $${signal.price}\n` +
        `Reason: ${decision.reason}\n` +
        `Amount: ${decision.suggestedAmount}¢\n` +
        (txHash
          ? `Receipt: [Basescan](https://sepolia.basescan.org/tx/${txHash})`
          : 'Receipt: (pending contract deploy)'),
      { dedupeKey: `pay-${signal.asset}-${decision.action}`, dedupeWindowMs: 60_000 },
    );
  } catch (err) {
    // Last-resort catch: individual modules should have absorbed their errors,
    // but any unhandled throw here gets logged and the loop continues normally.
    console.error('[agent] unexpected error in runOnce — skipping round:', err);
  }
}

// ─── Start ────────────────────────────────────────────────────────────────────
console.log('[agent] pay-gate starting…');
console.log(`[agent] loop interval: ${LOOP_INTERVAL_MS / 1000}s`);
console.log(`[agent] mock endpoint: ${MOCK_ENDPOINT}`);

// Boot Telegram interactive commands (polling bot, fire-and-forget).
setupCommands().catch((err) =>
  console.warn('[agent] setupCommands failed (non-fatal):', err),
);

// Run immediately, then on interval.
// .catch() is a belt-and-suspenders guard; runOnce() itself never throws.
runOnce().catch((err) => console.error('[agent] runOnce threw unexpectedly:', err));

setInterval(() => {
  runOnce().catch((err) => console.error('[agent] runOnce threw unexpectedly:', err));
}, LOOP_INTERVAL_MS);

// ─── Local mock server (/paid-mock) ──────────────────────────────────────────
// Minimal HTTP server for self-testing without external deps.
// Day 3: remove and point X402_TARGET_URL at a real x402-gated endpoint.
const MOCK_PORT = 3001;

const mockServer = createServer((req, res) => {
  if (req.url === '/paid-mock' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        data: {
          asset: 'ETH',
          price: 3_420.5,
          signal: 'bullish momentum — RSI 62, above 50-day MA',
          timestamp: new Date().toISOString(),
        },
      }),
    );
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

mockServer.on('error', (err) => {
  // Non-fatal: if the port is taken the x402 call will simply fail gracefully.
  console.warn(
    `[mock] server error (is port ${MOCK_PORT} already in use?): ${err.message}`,
  );
});

mockServer.listen(MOCK_PORT, () => {
  console.log(`[mock] /paid-mock listening on http://localhost:${MOCK_PORT}`);
});
