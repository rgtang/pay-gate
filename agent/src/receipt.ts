/**
 * receipt.ts — On-chain PaymentReceipt writer
 *
 * Contract: PaymentReceipt.sol on Base Sepolia
 *   issueReceipt(address payee, uint256 amount, string memo)
 *   event ReceiptIssued(address indexed payer, address indexed payee,
 *                       uint256 amount, string memo, uint256 timestamp)
 *
 * Usage as a library:  import { issueReceipt } from './receipt.js'
 * Usage as a CLI test: npx tsx src/receipt.ts
 */

import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import {
  createWalletClient,
  createPublicClient,
  http,
  parseAbi,
  type Address,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { withRetry, RATE_LIMIT_BACKOFF_MS } from './utils.js';

// ─── ABI (inline — matches deployed PaymentReceipt.sol) ───────────────────────

const RECEIPT_ABI = parseAbi([
  'function issueReceipt(address payee, uint256 amount, string memo) external',
  'event ReceiptIssued(address indexed payer, address indexed payee, uint256 amount, string memo, uint256 timestamp)',
]);

// ─── Module state ─────────────────────────────────────────────────────────────

let _rateLimitUntil = 0;

// ─── Internals ────────────────────────────────────────────────────────────────

function getClients() {
  const privateKey = process.env.WALLET_PRIVATE_KEY as `0x${string}` | undefined;
  const rpcUrl     = process.env.BASE_SEPOLIA_RPC;
  const contract   = process.env.PAYMENT_RECEIPT_ADDRESS as `0x${string}` | undefined;

  if (!privateKey || !rpcUrl || !contract) {
    throw new Error(
      'Missing env vars: WALLET_PRIVATE_KEY / BASE_SEPOLIA_RPC / PAYMENT_RECEIPT_ADDRESS',
    );
  }

  const account   = privateKeyToAccount(privateKey);
  const transport = http(rpcUrl);

  const walletClient = createWalletClient({ account, chain: baseSepolia, transport });
  const publicClient = createPublicClient({ chain: baseSepolia, transport });

  return { walletClient, publicClient, contract };
}

// ─── Export ───────────────────────────────────────────────────────────────────

/**
 * Write a payment receipt to the on-chain contract.
 *
 * @param payee   Recipient wallet address (must be a valid 0x… address)
 * @param amount  USDC amount in 6-decimal base units (e.g. 0.05 USDC = 50_000)
 * @param memo    Human-readable description, ≤100 chars
 * @returns TX hash on success, null on any failure — never throws
 */
export async function issueReceipt(
  payee: Address,
  amount: number,
  memo: string,
): Promise<`0x${string}` | null> {
  // Guard: skip if contract not configured.
  if (!process.env.PAYMENT_RECEIPT_ADDRESS) {
    console.log('[receipt] PAYMENT_RECEIPT_ADDRESS not set — skipping on-chain write');
    return null;
  }

  // Honour RPC rate-limit backoff.
  if (Date.now() < _rateLimitUntil) {
    console.warn(
      `[receipt] RPC rate-limited — skipping until ${new Date(_rateLimitUntil).toISOString()}`,
    );
    return null;
  }

  const result = await withRetry(
    'receipt',
    `payee=${payee} amount=${amount} memo="${memo.slice(0, 30)}"`,
    async () => {
      const { walletClient, publicClient, contract } = getClients();

      const txHash = await walletClient.writeContract({
        address: contract,
        abi: RECEIPT_ABI,
        functionName: 'issueReceipt',
        args: [payee, BigInt(amount), memo.slice(0, 100)],
      });

      await publicClient.waitForTransactionReceipt({ hash: txHash });

      console.log(`[receipt] ✅ on-chain receipt issued`);
      console.log(`[receipt] TX → https://sepolia.basescan.org/tx/${txHash}`);

      return txHash;
    },
    () => {
      _rateLimitUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
    },
  );

  return result ?? null;
}

// ─── CLI test (npx tsx src/receipt.ts) ───────────────────────────────────────

async function main() {
  console.log('─────────────────────────────────────────────');
  console.log('[receipt:main] on-chain receipt test');
  console.log('[receipt:main] contract :', process.env.PAYMENT_RECEIPT_ADDRESS ?? '(not set)');
  console.log('[receipt:main] rpc      :', process.env.BASE_SEPOLIA_RPC ?? '(not set)');
  console.log('[receipt:main] wallet   :', process.env.WALLET_PRIVATE_KEY ? '✓ set' : '✗ missing');
  console.log('─────────────────────────────────────────────');

  // Use a real address for the test payee. Fall back to the canonical
  // "vitalik.eth" address — any valid 0x… address works since the contract
  // only emits an event.
  const testPayee = (process.env.WALLET_ADDRESS ??
    '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045') as Address;

  const txHash = await issueReceipt(
    testPayee,               // payee (valid address)
    50_000,                  // 0.05 USDC
    'test receipt from CLI', // memo
  );

  if (txHash) {
    console.log('\n[receipt:main] ✅ Done. View on Basescan:');
    console.log(`  https://sepolia.basescan.org/tx/${txHash}`);
  } else {
    console.log('\n[receipt:main] ❌ Failed — check logs above and .env values.');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[receipt:main] fatal:', err);
    process.exit(1);
  });
}
