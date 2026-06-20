/**
 * llm.ts — OpenAI-compatible LLM client (default: DeepSeek)
 *
 * Exports:
 *   decide()              — generic tool-calling decision function (new)
 *   getPaymentDecision()  — legacy wrapper kept for index.ts compatibility
 *
 * Config (all from .env):
 *   LLM_API_KEY   — required
 *   LLM_BASE_URL  — default https://api.deepseek.com
 *   LLM_MODEL     — default deepseek-chat
 */

import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import OpenAI from 'openai';
import { withRetry, RATE_LIMIT_BACKOFF_MS } from './utils.js';
import { issueReceipt } from './receipt.js';

// ─── Singleton client ─────────────────────────────────────────────────────────

let _client: OpenAI | null = null;
let _rateLimitUntil = 0;

function getClient(): OpenAI {
  if (_client) return _client;
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new Error('LLM_API_KEY is not set in .env');
  _client = new OpenAI({
    apiKey,
    baseURL: process.env.LLM_BASE_URL ?? 'https://api.deepseek.com',
  });
  return _client;
}

// ─── Public types ─────────────────────────────────────────────────────────────

/**
 * Each handler receives the parsed tool-call arguments and returns a result
 * that decide() uses for logging and the on-chain receipt.
 */
export type ToolHandler = (args: Record<string, unknown>) => Promise<{
  /** Short action label written into the receipt memo, e.g. "pay" / "skip". */
  action: string;
  /** One-sentence reason written into the receipt memo. */
  reason: string;
  /** USDC amount in 6-decimal base units (0 for skip/noop). */
  amount?: number;
  /** Recipient address for the on-chain receipt; falls back to PAYEE_ADDRESS env. */
  payee?: `0x${string}`;
  /** If the handler already has a TX hash to surface, pass it here. */
  txHash?: `0x${string}` | null;
}>;

export interface DecideOptions {
  /** Identifies this decision loop in logs, e.g. "gateway-access". */
  scenario: string;
  /** Current state / market data — serialised into the user prompt. */
  data: Record<string, unknown>;
  /** Recent decision history — serialised into the user prompt. */
  history: unknown[];
  /** Budget or rate-limit status — serialised into the user prompt. */
  budget: Record<string, unknown>;
  /** Full system prompt; caller owns the domain logic. */
  systemPrompt: string;
  /** OpenAI-format tool definitions (type: 'function', schema in function.parameters). */
  tools: OpenAI.Chat.ChatCompletionTool[];
  /** tool-name → async handler; only the first tool call is executed per round. */
  handlers: Record<string, ToolHandler>;
}

export interface DecideResult {
  scenario: string;
  /** Tool name called (or 'noop' when the LLM returned no tool call). */
  action: string;
  reason: string;
  args: Record<string, unknown>;
  /** Receipt TX hash if one was issued (may be null). */
  txHash: `0x${string}` | null;
  elapsedMs: number;
}

// ─── decide() ─────────────────────────────────────────────────────────────────

/**
 * Generic single-round tool-calling decision function.
 *
 * 1. Builds a structured user prompt from data / history / budget.
 * 2. Calls the LLM with the caller-supplied tools (tool_choice: 'auto').
 * 3. Dispatches the first tool_call to the matching handler.
 * 4. Issues an on-chain receipt (including for skip/noop).
 * 5. Logs a structured summary line.
 * Never throws — returns a noop result on any failure.
 */
export async function decide(opts: DecideOptions): Promise<DecideResult> {
  const t0 = Date.now();
  const { scenario, data, history, budget, systemPrompt, tools, handlers } = opts;

  const makeNoop = (reason: string): DecideResult => ({
    scenario,
    action: 'noop',
    reason,
    args: {},
    txHash: null,
    elapsedMs: Date.now() - t0,
  });

  // ── Guard: config ────────────────────────────────────────────────────────
  if (!process.env.LLM_API_KEY) {
    console.warn('[llm:decide] LLM_API_KEY not set — returning noop');
    return makeNoop('LLM_API_KEY not set');
  }
  if (Date.now() < _rateLimitUntil) {
    console.warn(
      `[llm:decide] rate-limited until ${new Date(_rateLimitUntil).toISOString()} — returning noop`,
    );
    return makeNoop('rate-limited');
  }

  // ── Build user prompt ────────────────────────────────────────────────────
  const userPrompt = [
    `## Scenario: ${scenario}`,
    '',
    '### Current data',
    JSON.stringify(data, null, 2),
    '',
    '### Recent history (last entries first)',
    JSON.stringify(history, null, 2),
    '',
    '### Budget / status',
    JSON.stringify(budget, null, 2),
  ].join('\n');

  let result: DecideResult;

  try {
    const model = process.env.LLM_MODEL ?? 'deepseek-chat';

    // ── LLM call (with retry + 429 backoff) ─────────────────────────────
    const response = await withRetry(
      'llm:decide',
      `scenario=${scenario} model=${model}`,
      async () =>
        getClient().chat.completions.create({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          tools,
          tool_choice: 'auto',
          temperature: 0.2,
        }),
      () => {
        _rateLimitUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
      },
    );

    if (!response) return makeNoop('LLM call failed after retries');

    // ── Parse tool call ──────────────────────────────────────────────────
    const toolCall = response.choices[0]?.message?.tool_calls?.[0];

    if (!toolCall) {
      result = makeNoop('LLM returned no tool call');
    } else {
      const toolName = toolCall.function.name;

      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(toolCall.function.arguments) as Record<string, unknown>;
      } catch {
        console.warn('[llm:decide] could not parse tool arguments — using {}');
      }

      const handler = handlers[toolName];
      if (!handler) {
        console.warn(`[llm:decide] no handler registered for tool "${toolName}" — noop`);
        result = {
          scenario,
          action: toolName,
          reason: 'no handler registered',
          args,
          txHash: null,
          elapsedMs: Date.now() - t0,
        };
      } else {
        // Call handler exactly once; capture everything from it.
        const hr = await handler(args);
        result = {
          scenario,
          action: hr.action,
          reason: hr.reason,
          args,
          txHash: hr.txHash ?? null,
          elapsedMs: Date.now() - t0,
        };

        // ── On-chain receipt (every decision, including decline) ─────────
        const payee = (
          hr.payee ??
          (process.env.PAYEE_ADDRESS as `0x${string}` | undefined) ??
          '0x0000000000000000000000000000000000000000'
        ) as `0x${string}`;
        const memo = `${hr.action}|${hr.reason}`.slice(0, 100);
        const receiptTx = await issueReceipt(payee, hr.amount ?? 0, memo);
        if (receiptTx && !result.txHash) result.txHash = receiptTx;
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[llm:decide] unexpected error — returning noop:', msg);
    result = makeNoop(msg);
  }

  // ── Structured log ───────────────────────────────────────────────────────
  console.log(
    '[llm:decide]',
    JSON.stringify({
      scenario: result.scenario,
      action:   result.action,
      elapsedMs: result.elapsedMs,
      argsSummary: Object.keys(result.args).join(', ') || '(none)',
      txHash: result.txHash ?? undefined,
    }),
  );

  return result;
}

// ─── Legacy: getPaymentDecision (kept for index.ts) ───────────────────────────

export interface PaymentSignal {
  asset: string;
  price: number;
  volume24h: number;
  sentiment: string;
}

export interface PaymentDecision {
  action: 'pay' | 'skip';
  reason: string;
  suggestedAmount: number;
  confidence: number;
}

const DECISION_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'payment_decision',
    description: 'Return a structured payment decision based on the current market signal.',
    parameters: {
      type: 'object',
      properties: {
        action:          { type: 'string', enum: ['pay', 'skip'] },
        reason:          { type: 'string' },
        suggestedAmount: { type: 'number', description: 'USD cents' },
        confidence:      { type: 'number', description: '0–1' },
      },
      required: ['action', 'reason', 'suggestedAmount', 'confidence'],
    },
  },
};

export async function getPaymentDecision(
  signal: PaymentSignal,
): Promise<PaymentDecision | null> {
  if (!process.env.LLM_API_KEY) {
    console.warn('[llm] LLM_API_KEY not set in .env — skipping round');
    return null;
  }
  if (Date.now() < _rateLimitUntil) {
    console.warn(`[llm] rate-limited until ${new Date(_rateLimitUntil).toISOString()}`);
    return null;
  }

  const model = process.env.LLM_MODEL ?? 'deepseek-chat';

  return withRetry(
    'llm',
    `model=${model} asset=${signal.asset}`,
    async () => {
      const res = await getClient().chat.completions.create({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You are an autonomous AI payment agent on Base Sepolia. ' +
              'Evaluate market signals and decide whether to trigger a micropayment.',
          },
          {
            role: 'user',
            content:
              `Asset: ${signal.asset}\nPrice: $${signal.price}\n` +
              `24h Volume: $${signal.volume24h.toLocaleString()}\nSentiment: ${signal.sentiment}\n` +
              'Call payment_decision.',
          },
        ],
        tools: [DECISION_TOOL],
        tool_choice: { type: 'function', function: { name: 'payment_decision' } },
        temperature: 0.2,
      });

      const tc = res.choices[0]?.message?.tool_calls?.[0];
      if (!tc) throw new Error('no tool call in response');
      return JSON.parse(tc.function.arguments) as PaymentDecision;
    },
    () => {
      _rateLimitUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
    },
  );
}

// ─── CLI test (npx tsx src/llm.ts) ───────────────────────────────────────────

async function main() {
  console.log('─────────────────────────────────────────────');
  console.log('[llm:main] decide() smoke test');
  console.log('[llm:main] model  :', process.env.LLM_MODEL ?? 'deepseek-chat');
  console.log('[llm:main] apiKey :', process.env.LLM_API_KEY ? '✓ set' : '✗ missing');
  console.log('─────────────────────────────────────────────\n');

  const result = await decide({
    scenario: 'gateway-access',

    data: {
      endpoint: 'https://api.example.com/market-data',
      status: 402,
      requiredPayment: { asset: 'USDC', amount: 50000, network: 'base-sepolia' },
      currentPrice: 3_420.5,
    },

    history: [
      { ts: Date.now() - 60_000, action: 'pay',  amount: 50000, success: true },
      { ts: Date.now() - 120_000, action: 'skip', reason: 'price below threshold' },
    ],

    budget: {
      remainingBudgetUSDC: 500_000,   // 0.50 USDC
      maxPerCallUSDC:      50_000,    // 0.05 USDC
      callsThisHour:       2,
      maxCallsPerHour:     10,
    },

    systemPrompt:
      'You are an AI gateway agent. Evaluate whether to pay a 402-gated endpoint. ' +
      'Call "approve_payment" if the request is worth paying, or "decline_payment" if not. ' +
      'Be concise — one sentence for the reason.',

    tools: [
      {
        type: 'function',
        function: {
          name: 'approve_payment',
          description: 'Approve and execute the micropayment to unlock the endpoint.',
          parameters: {
            type: 'object',
            properties: {
              reason:       { type: 'string', description: 'Why this is worth paying.' },
              amountUSDC:   { type: 'number', description: 'Amount to pay in USDC base units (6 dec).' },
            },
            required: ['reason', 'amountUSDC'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'decline_payment',
          description: 'Decline — do not pay this round.',
          parameters: {
            type: 'object',
            properties: {
              reason: { type: 'string', description: 'Why this is not worth paying.' },
            },
            required: ['reason'],
          },
        },
      },
    ],

    handlers: {
      approve_payment: async (args) => ({
        action: 'pay',
        reason: String(args.reason ?? ''),
        amount: Number(args.amountUSDC ?? 0),
        payee:  (process.env.PAYEE_ADDRESS ?? '0x0000000000000000000000000000000000000000') as `0x${string}`,
      }),

      decline_payment: async (args) => ({
        action: 'skip',
        reason: String(args.reason ?? ''),
        amount: 0,
        payee:  '0x0000000000000000000000000000000000000000' as `0x${string}`,
      }),
    },
  });

  console.log('\n[llm:main] result:');
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[llm:main] fatal:', err);
    process.exit(1);
  });
}
