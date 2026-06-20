/**
 * subscription.ts — SaaS subscription evaluation scenario
 *
 * Uses decide() from llm.ts to evaluate each subscription renewal.
 * Tools:
 *   pay_for_service → x402Fetch real payment + on-chain receipt via decide()
 *   decline         → on-chain receipt via decide() (no payment)
 *
 * Usage:  npx tsx src/subscription.ts
 */

import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { decide, type ToolHandler } from './llm.js';
import { callPaidEndpoint } from './x402.js';
import { sleep } from './utils.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ServiceData {
  serviceId: string;           // e.g. "github-copilot"
  displayName: string;         // human label for logs
  currentPriceUSDC: number;   // this month's price, USDC 6-decimal units
  lastMonthPriceUSDC: number; // last month's price, same units
}

export interface UsageRecord {
  date: string;                // ISO date string
  action: string;              // "api_call" | "login" | "export" | …
  count: number;               // events that day
}

export interface BudgetStatus {
  monthlyBudgetUSDC: number;  // total monthly cap, USDC 6-dec
  spentUSDC: number;          // already committed this month
}

// ─── System prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are an AI agent managing SaaS subscriptions for an indie developer.
Your goal: pay only for subscriptions that bring real value, and decline obvious price hikes.

Guidelines:
- If a subscription's price increased > 30% vs last month, decline it.
- If user hasn't used the service in 30+ days based on history, decline.
- If total monthly spend already > 80% of budget, decline new subscriptions.
- Otherwise, approve.

Be conservative with money. Declining is fine, the user can manually approve later.`;

// ─── Tools ────────────────────────────────────────────────────────────────────

const SUBSCRIPTION_TOOLS: Parameters<typeof decide>[0]['tools'] = [
  {
    type: 'function',
    function: {
      name: 'pay_for_service',
      description:
        'Approve and pay for this subscription renewal. ' +
        'Only call this when the service passes all guidelines.',
      parameters: {
        type: 'object',
        properties: {
          serviceId: { type: 'string', description: 'Exact service identifier.' },
          amount:    { type: 'number', description: 'Amount in USDC 6-decimal base units.' },
          reason:    { type: 'string', description: 'One sentence: why this is worth paying.' },
        },
        required: ['serviceId', 'amount', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'decline',
      description:
        'Decline this subscription payment. ' +
        'Call when any guideline is violated (price hike, unused, over budget).',
      parameters: {
        type: 'object',
        properties: {
          serviceId: { type: 'string' },
          reason:    { type: 'string', description: 'One sentence: which guideline was violated.' },
        },
        required: ['serviceId', 'reason'],
      },
    },
  },
];

// ─── evaluateSubscription ─────────────────────────────────────────────────────

/**
 * Run one subscription evaluation round.
 * Returns the DecideResult from decide().
 */
export async function evaluateSubscription(
  service: ServiceData,
  usageHistory: UsageRecord[],
  budget: BudgetStatus,
) {
  const remainingUSDC  = budget.monthlyBudgetUSDC - budget.spentUSDC;
  const spentPct       = Math.round((budget.spentUSDC / budget.monthlyBudgetUSDC) * 100);
  const priceChangePct = Math.round(
    ((service.currentPriceUSDC - service.lastMonthPriceUSDC) / service.lastMonthPriceUSDC) * 100,
  );

  // The x402 payment URL (real USDC transfer — needs Base Sepolia USDC in wallet).
  // Falls back to X402_TARGET_URL; if that's the local mock, no real USDC moves.
  const X402_URL = process.env.X402_PAY_URL ?? process.env.X402_TARGET_URL ?? 'https://x402.org/protected';

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handlers: Record<string, ToolHandler> = {

    pay_for_service: async (args) => {
      const svcId  = String(args.serviceId ?? service.serviceId);
      const amount = Number(args.amount   ?? service.currentPriceUSDC);
      const why    = String(args.reason   ?? '');

      // Attempt real x402 micropayment (capped at $0.05 USDC by x402.ts guard).
      // Failure is non-fatal — receipt is still issued.
      console.log(`[subscription] ▶ x402 pay for ${svcId} → ${X402_URL}`);
      const x402Result = await callPaidEndpoint(X402_URL);
      if (x402Result.success) {
        console.log(`[subscription] ✅ x402 payment accepted for ${svcId}`);
      } else {
        console.warn(`[subscription] ⚠ x402 payment skipped/failed for ${svcId}: ${x402Result.error ?? 'unknown'}`);
      }

      // Encode serviceId into reason so decide() builds memo: "pay|svcId|why"
      return {
        action: 'pay',
        reason: `${svcId}|${why}`,
        amount,
        payee: (process.env.PAYEE_ADDRESS ?? '0x0000000000000000000000000000000000000000') as `0x${string}`,
      };
    },

    decline: async (args) => {
      const svcId = String(args.serviceId ?? service.serviceId);
      const why   = String(args.reason    ?? '');

      // Encode serviceId into reason so decide() builds memo: "decline|svcId|why"
      return {
        action: 'decline',
        reason: `${svcId}|${why}`,
        amount: 0,
        payee:  '0x0000000000000000000000000000000000000000' as `0x${string}`,
      };
    },
  };

  // ── Call decide() ─────────────────────────────────────────────────────────

  return decide({
    scenario: `subscription:${service.serviceId}`,

    data: {
      serviceId:         service.serviceId,
      displayName:       service.displayName,
      currentPriceUSDC:  service.currentPriceUSDC,
      lastMonthPriceUSDC: service.lastMonthPriceUSDC,
      priceChangePercent: priceChangePct,
    },

    history: usageHistory.slice(0, 10), // last 10 records

    budget: {
      monthlyBudgetUSDC: budget.monthlyBudgetUSDC,
      spentUSDC:         budget.spentUSDC,
      remainingUSDC,
      spentPercent:      spentPct,
    },

    systemPrompt: SYSTEM_PROMPT,
    tools:        SUBSCRIPTION_TOOLS,
    handlers,
  });
}

// ─── CLI test (npx tsx src/subscription.ts) ───────────────────────────────────

async function main() {
  console.log('═══════════════════════════════════════════════');
  console.log(' Subscription Evaluation — multi-round test');
  console.log('═══════════════════════════════════════════════\n');

  // Shared monthly budget: $50 USDC = 50_000_000 units
  const MONTHLY_BUDGET = 50_000_000;

  const cases: Array<{
    service: ServiceData;
    usage: UsageRecord[];
    budget: BudgetStatus;
    expectation: string;
  }> = [
    // ── Round 1: should PAY — price flat, used 2 days ago, budget 30% ──
    {
      service: {
        serviceId:          'github-copilot',
        displayName:        'GitHub Copilot',
        currentPriceUSDC:   10_000_000,  // $10
        lastMonthPriceUSDC: 10_000_000,  // $10 — no change
      },
      usage: [
        { date: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), action: 'code_completion', count: 312 },
        { date: new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10), action: 'code_completion', count: 289 },
        { date: new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10), action: 'code_completion', count: 401 },
      ],
      budget: { monthlyBudgetUSDC: MONTHLY_BUDGET, spentUSDC: 15_000_000 }, // 30%
      expectation: 'PAY',
    },

    // ── Round 2: should PAY — price +10%, used 5 days ago, budget 40% ──
    {
      service: {
        serviceId:          'linear',
        displayName:        'Linear',
        currentPriceUSDC:   8_800_000,   // $8.80
        lastMonthPriceUSDC: 8_000_000,   // $8.00 — +10%
      },
      usage: [
        { date: new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10), action: 'issue_created', count: 14 },
        { date: new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10), action: 'issue_closed', count: 9 },
        { date: new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10), action: 'sprint_review', count: 1 },
      ],
      budget: { monthlyBudgetUSDC: MONTHLY_BUDGET, spentUSDC: 20_000_000 }, // 40%
      expectation: 'PAY',
    },

    // ── Round 3: should DECLINE — price +50% (> 30% threshold) ──────────
    {
      service: {
        serviceId:          'notion',
        displayName:        'Notion',
        currentPriceUSDC:   12_000_000,  // $12
        lastMonthPriceUSDC: 8_000_000,   // $8 — +50% hike
      },
      usage: [
        { date: new Date(Date.now() - 1 * 864e5).toISOString().slice(0, 10), action: 'page_edit', count: 7 },
        { date: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), action: 'page_view', count: 22 },
      ],
      budget: { monthlyBudgetUSDC: MONTHLY_BUDGET, spentUSDC: 10_000_000 }, // 20%
      expectation: 'DECLINE (price hike +50%)',
    },

    // ── Round 4: should DECLINE — unused for 45 days ──────────────────
    {
      service: {
        serviceId:          'figma',
        displayName:        'Figma',
        currentPriceUSDC:   12_000_000,  // $12
        lastMonthPriceUSDC: 12_000_000,  // $12 — flat
      },
      usage: [
        { date: new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10), action: 'file_open', count: 2 },
        { date: new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10), action: 'file_open', count: 1 },
      ],
      budget: { monthlyBudgetUSDC: MONTHLY_BUDGET, spentUSDC: 12_500_000 }, // 25%
      expectation: 'DECLINE (unused 45 days)',
    },

    // ── Round 5: should DECLINE — budget 85% spent ────────────────────
    {
      service: {
        serviceId:          'vercel',
        displayName:        'Vercel Pro',
        currentPriceUSDC:   21_000_000,  // $21
        lastMonthPriceUSDC: 20_000_000,  // $20 — +5%
      },
      usage: [
        { date: new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10), action: 'deployment', count: 8 },
        { date: new Date(Date.now() - 4 * 864e5).toISOString().slice(0, 10), action: 'deployment', count: 5 },
      ],
      budget: { monthlyBudgetUSDC: MONTHLY_BUDGET, spentUSDC: 42_500_000 }, // 85%
      expectation: 'DECLINE (budget 85%)',
    },
  ];

  let passed = 0;

  for (let i = 0; i < cases.length; i++) {
    const { service, usage, budget, expectation } = cases[i]!;

    console.log(`\n${'─'.repeat(55)}`);
    console.log(`Round ${i + 1}/5  ${service.displayName}  (expect: ${expectation})`);
    console.log('─'.repeat(55));

    const result = await evaluateSubscription(service, usage, budget);

    const ok = result.action === (expectation.startsWith('PAY') ? 'pay' : 'decline');
    console.log(`\n→ action: ${result.action.toUpperCase()}${ok ? ' ✅' : ' ⚠ (unexpected)'}`);
    console.log(`→ reason: ${result.reason}`);
    console.log(`→ tx    : ${result.txHash ?? '(no tx)'}`);
    if (ok) passed++;

    // Rate-limit: small pause between LLM calls
    if (i < cases.length - 1) await sleep(2_000);
  }

  console.log(`\n${'═'.repeat(55)}`);
  console.log(` Done: ${passed}/${cases.length} matched expectations`);
  console.log(` 💡 Check USDC transfers: https://sepolia.basescan.org/address/${
    process.env.WALLET_ADDRESS ?? '(set WALLET_ADDRESS in .env)'
  }#tokentxns`);
  console.log('═'.repeat(55));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[subscription:main] fatal:', err);
    process.exit(1);
  });
}
