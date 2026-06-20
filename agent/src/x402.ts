/**
 * x402.ts — x402 payment protocol client
 *
 * Real x402 flow (x402-fetch v1):
 *   1. Client hits resource URL
 *   2. Server returns 402 + payment requirements JSON
 *   3. wrapFetchWithPayment signs a USDC EIP-3009 transferWithAuthorization
 *   4. Client retries with X-Payment header → server verifies → 200
 *
 * Usage as a library:   import { callPaidEndpoint, x402Fetch } from './x402.js'
 * Usage as a CLI test:  npx tsx src/x402.ts
 */

import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { createWalletClient, http, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { wrapFetchWithPayment } from 'x402-fetch';
import { withRetry, RATE_LIMIT_BACKOFF_MS } from './utils.js';

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Maximum USDC per single x402 call.
 * parseUnits('0.05', 6) = 50_000n (USDC has 6 decimals).
 * wrapFetchWithPayment will refuse to pay more than this for any single request.
 */
const MAX_PAYMENT_USDC = parseUnits('0.05', 6);

/**
 * Coinbase x402 public demo endpoint — requires a tiny USDC payment on Base Sepolia.
 * Replace with any x402-gated API URL, or set X402_TARGET_URL in .env.
 */
const DEFAULT_TEST_ENDPOINT = 'https://x402.org/protected';

// ─── Module state ─────────────────────────────────────────────────────────────

// Lazy singletons — created on first use so WALLET_PRIVATE_KEY is definitely loaded.
let _wrappedFetch: ((input: RequestInfo, init?: RequestInit) => Promise<Response>) | null = null;

// 429 backoff state: skip calls until this timestamp.
let _rateLimitUntil = 0;

/** The viem WalletClient for this agent's Base Sepolia wallet (lazy). */
export let walletClient: ReturnType<typeof createWalletClient> | null = null;

// ─── Internals ────────────────────────────────────────────────────────────────

function getWrappedFetch(): (input: RequestInfo, init?: RequestInit) => Promise<Response> {
  if (_wrappedFetch) return _wrappedFetch;

  const privateKey = process.env.WALLET_PRIVATE_KEY as `0x${string}` | undefined;
  if (!privateKey) throw new Error('WALLET_PRIVATE_KEY is not set in .env');

  // privateKeyToAccount gives a LocalAccount (satisfies EvmSigner).
  // x402 only needs signTypedData to produce an EIP-3009 authorization;
  // the x402 facilitator/server broadcasts the actual on-chain tx.
  const account = privateKeyToAccount(privateKey);

  // createWalletClient is stored for future on-chain writes (e.g. receipt.ts).
  walletClient = createWalletClient({
    account,
    chain: baseSepolia,
    transport: http(process.env.RPC_URL),
  });

  _wrappedFetch = wrapFetchWithPayment(fetch, account, MAX_PAYMENT_USDC);
  return _wrappedFetch;
}

// ─── Exports ──────────────────────────────────────────────────────────────────

/**
 * Drop-in replacement for globalThis.fetch that automatically handles 402 responses:
 * signs a USDC payment and retries the request transparently.
 *
 * Exported so other modules can use it directly without going through callPaidEndpoint.
 *
 * @example
 *   import { x402Fetch } from './x402.js';
 *   const res = await x402Fetch('https://some-paid-api.example.com/data');
 */
export const x402Fetch = (input: RequestInfo, init?: RequestInit): Promise<Response> =>
  getWrappedFetch()(input, init);

export interface PaymentResult {
  success: boolean;
  txHash?: `0x${string}`;
  responseBody?: unknown;
  error?: string;
}

/**
 * Calls a payment-gated URL, handling the full x402 flow automatically.
 * Retries once on transient errors; backs off 5 min on 429.
 * Returns a PaymentResult — never throws.
 */
export async function callPaidEndpoint(url: string): Promise<PaymentResult> {
  // Guard: private key required for signing payments.
  if (!process.env.WALLET_PRIVATE_KEY) {
    console.warn('[x402] WALLET_PRIVATE_KEY not set — skipping payment call');
    return { success: false, error: 'no private key configured' };
  }

  // Honour 429 backoff from a previous round.
  if (Date.now() < _rateLimitUntil) {
    console.warn(
      `[x402] rate-limited — skipping until ${new Date(_rateLimitUntil).toISOString()}`,
    );
    return { success: false, error: 'rate-limited' };
  }

  console.log(`[x402] calling ${url}`);

  const result = await withRetry(
    'x402',
    `url=${url}`,
    async () => {
      let res: Response;
      try {
        res = await getWrappedFetch()(url);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // x402-fetch throws when 402 body is malformed (e.g. proxy strips it).
        // Treat as a transient failure so withRetry can retry once.
        if (msg.includes('map') || msg.includes('accepts') || msg.includes('undefined')) {
          throw new Error(`x402 parse error (proxy may have stripped 402 body): ${msg}`);
        }
        throw err;
      }

      // Propagate 429 so withRetry triggers the on429 callback.
      if (res.status === 429) {
        throw Object.assign(new Error('429 Too Many Requests'), { status: 429 });
      }

      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);

      const body = await res.json().catch(() => ({}));
      return { success: true, responseBody: body } as PaymentResult;
    },
    () => {
      _rateLimitUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
    },
  );

  return result ?? { success: false, error: 'failed after retries' };
}

// ─── CLI test (npx tsx src/x402.ts) ──────────────────────────────────────────

async function main() {
  const url = process.env.X402_TARGET_URL ?? DEFAULT_TEST_ENDPOINT;

  console.log('─────────────────────────────────────────────');
  console.log('[x402:main] x402 payment test');
  console.log('[x402:main] endpoint :', url);
  console.log('[x402:main] max pay  : $0.05 USDC (Base Sepolia)');
  console.log('[x402:main] wallet   :', process.env.WALLET_PRIVATE_KEY ? '✓ set' : '✗ missing');
  console.log('─────────────────────────────────────────────');

  const result = await callPaidEndpoint(url);

  console.log('\n[x402:main] result:');
  console.log(JSON.stringify(result, null, 2));

  if (result.success) {
    console.log('\n[x402:main] ✅ Payment succeeded.');
    console.log(
      '[x402:main] View wallet TX history on Basescan:',
      `https://sepolia.basescan.org/address/${
        process.env.WALLET_ADDRESS ?? '(set WALLET_ADDRESS in .env to get a direct link)'
      }`,
    );
  } else {
    console.log('\n[x402:main] ❌ Payment failed:', result.error);
  }
}

// Run only when this file is executed directly: npx tsx src/x402.ts
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[x402:main] fatal:', err);
    process.exit(1);
  });
}
