/**
 * Dashboard — Server Component.
 * Reads ReceiptIssued events from PaymentReceipt.sol via chunked viem getLogs.
 * Revalidates every 60 s (Next.js ISR).
 *
 * Required env vars (NEXT_PUBLIC_* so Next.js embeds them at build/request time):
 *   NEXT_PUBLIC_BASE_SEPOLIA_RPC   RPC endpoint
 *   NEXT_PUBLIC_CONTRACT_ADDRESS   PaymentReceipt contract address
 *   NEXT_PUBLIC_DEPLOY_BLOCK       Block # when contract was deployed (from Basescan)
 *   NEXT_PUBLIC_AGENT_ADDRESS      Agent wallet — shown for ETH balance
 *   NEXT_PUBLIC_EXPLORER_URL       Block explorer base URL
 */

import Link from 'next/link';
import { ExternalLink, Zap, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import { createPublicClient, http, parseAbi, formatEther, formatUnits } from 'viem';
import { baseSepolia } from 'viem/chains';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import SpendChart, { type ChartPoint } from './_chart';
import CopyButton from './_copy';

export const revalidate = 60;

// ─── Constants ────────────────────────────────────────────────────────────────

const EXPLORER = process.env.NEXT_PUBLIC_EXPLORER_URL ?? 'https://sepolia.basescan.org';
const CHUNK    = 2000n;
const MAX_ITER = 100;   // safety: at most 200 000 blocks

const RECEIPT_ABI = parseAbi([
  'event ReceiptIssued(address indexed payer, address indexed payee, uint256 amount, string memo, uint256 timestamp)',
]);

// ─── Types ────────────────────────────────────────────────────────────────────

interface Receipt {
  payer:     string;
  payee:     string;
  amount:    number;   // USDC (already divided by 1e6)
  memo:      string;
  timestamp: number;   // Unix seconds
  txHash:    string;
}

interface ParsedMemo {
  action:  'pay' | 'decline' | 'unknown';
  target:  string;
  detail:  string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseMemo(raw: string): ParsedMemo {
  const parts = raw.split('|');
  if (parts.length >= 2 && (parts[0] === 'pay' || parts[0] === 'decline')) {
    return { action: parts[0] as 'pay' | 'decline', target: parts[1] ?? '', detail: parts.slice(2).join(' ') };
  }
  return {
    action:  raw.toLowerCase().includes('decline') ? 'decline' : 'pay',
    target:  'gateway',
    detail:  raw.slice(0, 80),
  };
}

function shortAddr(a: string) { return `${a.slice(0, 6)}…${a.slice(-4)}`; }
function shortHash(h: string) { return `${h.slice(0, 8)}…${h.slice(-6)}`; }

function relTime(ts: number): string {
  const d = Date.now() / 1000 - ts;
  if (d < 60)    return `${Math.floor(d)}s ago`;
  if (d < 3600)  return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}

function fmtHHMM(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function fmtDateTime(ts: number): string {
  return new Date(ts * 1000).toLocaleString('en-GB', {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

// ─── Data fetching ────────────────────────────────────────────────────────────

// Typed shape of each decoded ReceiptIssued log entry.
type ReceiptLog = {
  args: {
    payer?:     `0x${string}`;
    payee?:     `0x${string}`;
    amount?:    bigint;
    memo?:      string;
    timestamp?: bigint;
  };
  transactionHash: `0x${string}` | null;
};

async function fetchAllReceipts(): Promise<{ receipts: Receipt[]; error: string | null }> {
  const rpc      = process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC ?? 'https://sepolia.base.org';
  const contract = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS as `0x${string}` | undefined;
  const deployBlockStr = process.env.NEXT_PUBLIC_DEPLOY_BLOCK;

  if (!contract || contract === '0x0000000000000000000000000000000000000000') {
    return { receipts: [], error: null };
  }

  try {
    const client = createPublicClient({ chain: baseSepolia, transport: http(rpc) });

    const latest    = await client.getBlockNumber();
    const deployNum = deployBlockStr ? BigInt(deployBlockStr) : 0n;
    const startRaw  = deployNum > 0n
      ? deployNum
      : latest > 50000n ? latest - 50000n : 0n;
    let   fromBlock = startRaw;

    const allLogs: ReceiptLog[] = [];
    let iter = 0;

    while (fromBlock <= latest && iter < MAX_ITER) {
      const toBlock = fromBlock + CHUNK - 1n < latest ? fromBlock + CHUNK - 1n : latest;
      const chunk = await client.getLogs({
        address:   contract,
        event:     RECEIPT_ABI[0],
        fromBlock,
        toBlock,
      }) as unknown as ReceiptLog[];
      allLogs.push(...chunk);
      fromBlock = toBlock + 1n;
      iter++;
    }

    const receipts: Receipt[] = allLogs
      .filter((l) => l.args.timestamp !== undefined)
      .map((l) => ({
        payer:     l.args.payer     ?? '0x',
        payee:     l.args.payee     ?? '0x',
        amount:    Number(l.args.amount ?? 0n) / 1_000_000,
        memo:      l.args.memo      ?? '',
        timestamp: Number(l.args.timestamp ?? 0n),
        txHash:    l.transactionHash ?? '',
      }))
      .sort((a, b) => b.timestamp - a.timestamp);

    return { receipts, error: null };
  } catch (err) {
    console.error('[dashboard] getLogs failed:', err);
    return {
      receipts: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function getAgentETH(): Promise<string> {
  const addr = process.env.NEXT_PUBLIC_AGENT_ADDRESS as `0x${string}` | undefined;
  if (!addr || addr === '0x0000000000000000000000000000000000000000') return '—';
  try {
    const client = createPublicClient({
      chain: baseSepolia,
      transport: http(process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC ?? 'https://sepolia.base.org'),
    });
    const bal = await client.getBalance({ address: addr });
    return `${parseFloat(formatEther(bal)).toFixed(4)} ETH`;
  } catch {
    return '—';
  }
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default async function DashboardPage() {
  const [{ receipts, error }, ethBalance] = await Promise.all([
    fetchAllReceipts(),
    getAgentETH(),
  ]);

  const contractAddr = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS ?? '';
  const agentAddr    = process.env.NEXT_PUBLIC_AGENT_ADDRESS    ?? '';
  const isLive       = contractAddr && contractAddr !== '0x0000000000000000000000000000000000000000';

  // ── Stats ────────────────────────────────────────────────────────────────

  const pays    = receipts.filter((r) => parseMemo(r.memo).action === 'pay');
  const declines = receipts.filter((r) => parseMemo(r.memo).action === 'decline');
  const totalUSDC = pays.reduce((s, r) => s + r.amount, 0);
  const lastTs    = receipts[0]?.timestamp ?? null;

  // ── Chart data (ascending, cumulative spend) ─────────────────────────────

  const chartData: ChartPoint[] = [];
  let cum = 0;
  [...receipts]
    .sort((a, b) => a.timestamp - b.timestamp)
    .forEach((r) => {
      const p = parseMemo(r.memo);
      if (p.action === 'pay') cum += r.amount;
      chartData.push({ time: fmtHHMM(r.timestamp), cumUSDC: parseFloat(cum.toFixed(6)), action: p.action });
    });

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-[#080c10] text-[#c8daea]">

      {/* ── Header ── */}
      <header className="sticky top-0 z-20 border-b border-white/8 bg-[#080c10]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="font-mono text-sm font-bold text-teal-400 hover:text-teal-300">
              PAY-GATE
            </Link>
            <span className="text-white/20">/</span>
            <span className="font-mono text-sm text-white/50">Dashboard</span>
          </div>

          <div className="flex items-center gap-3">
            {/* Live badge */}
            <span className={`flex items-center gap-1.5 text-xs font-mono ${isLive ? 'text-teal-400' : 'text-amber-400'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${isLive ? 'bg-teal-400 live-dot' : 'bg-amber-400'}`} />
              {isLive ? 'LIVE · Base Sepolia' : 'DEMO MODE'}
            </span>

            {/* Contract address badge */}
            {contractAddr && contractAddr !== '0x0000000000000000000000000000000000000000' && (
              <div className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 font-mono text-xs text-white/60">
                <span>{shortAddr(contractAddr)}</span>
                <CopyButton text={contractAddr} />
                <a
                  href={`${EXPLORER}/address/${contractAddr}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-0.5 text-white/30 hover:text-teal-400 transition-colors"
                >
                  <ExternalLink size={11} />
                </a>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6 space-y-6">

        {/* ── Error banner ── */}
        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm font-mono text-red-400">
            <span className="mt-0.5 shrink-0">⚠</span>
            <div>
              <p className="font-semibold">RPC error — showing cached data</p>
              <p className="text-xs text-red-400/70 mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {/* ── 4 Stat cards ── */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            icon={<Zap size={16} className="text-teal-400" />}
            label="Total Decisions"
            value={receipts.length.toString()}
            sub={`${pays.length} pay · ${declines.length} decline`}
          />
          <StatCard
            icon={<TrendingUp size={16} className="text-teal-400" />}
            label="Auto-Pays Triggered"
            value={pays.length.toString()}
            sub={`$${totalUSDC.toFixed(4)} USDC total`}
          />
          <StatCard
            icon={<ShieldCheck size={16} className="text-teal-400" />}
            label="Last Update"
            value={lastTs ? relTime(lastTs) : '—'}
            sub={lastTs ? fmtDateTime(lastTs) : 'No events yet'}
          />
          <StatCard
            icon={<Wallet size={16} className="text-teal-400" />}
            label="Gas (ETH) Balance"
            value={ethBalance}
            sub={agentAddr ? shortAddr(agentAddr) : 'set AGENT_ADDRESS'}
          />
        </div>

        {/* ── 1.5 Differentiator ── */}
        <div className="relative overflow-hidden rounded-xl border border-teal-500/30 bg-gradient-to-br from-teal-500/8 to-transparent p-6">
          <div className="absolute -right-8 -top-8 h-32 w-32 rounded-full bg-teal-500/5 blur-2xl" />
          <div className="flex items-start gap-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-teal-500/15 text-teal-400">
              <ShieldCheck size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h2 className="text-sm font-semibold text-teal-300">Key Differentiator</h2>
                <Badge variant="success" className="text-[10px] px-1.5 py-0">on-chain audit</Badge>
              </div>
              <p className="text-sm text-white/70 leading-relaxed max-w-2xl">
                Every AI decision — <span className="text-teal-400 font-semibold">pay AND decline</span> — is
                permanently recorded on-chain via <code className="rounded bg-white/8 px-1 text-xs font-mono">issueReceipt()</code>.
                Traditional payment systems only log successful transfers. Pay-Gate creates a
                <span className="text-white font-medium"> tamper-proof audit trail for rejections too</span>,
                enabling verifiable accountability that no off-chain database can fake.
              </p>
              <div className="mt-3 flex items-center gap-3 text-xs font-mono">
                <span className="flex items-center gap-1 text-teal-400/80">
                  <span className="h-1 w-1 rounded-full bg-teal-400" />
                  {pays.length} pays recorded
                </span>
                <span className="flex items-center gap-1 text-red-400/80">
                  <span className="h-1 w-1 rounded-full bg-red-400" />
                  {declines.length} declines recorded
                </span>
                <span className="text-white/30">·</span>
                <a
                  href={`${EXPLORER}/address/${contractAddr}#events`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-white/40 hover:text-teal-400 transition-colors"
                >
                  View on Basescan <ExternalLink size={10} />
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* ── Spend chart ── */}
        <Card className="border-white/8 bg-[#0d1520]">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-mono font-semibold text-white/70">
              <TrendingUp size={14} className="text-teal-400" />
              Cumulative USDC Spend
            </CardTitle>
          </CardHeader>
          <CardContent>
            <SpendChart data={chartData} />
          </CardContent>
        </Card>

        {/* ── Decision table (latest 20) ── */}
        <Card className="border-white/8 bg-[#0d1520]">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between text-sm font-mono font-semibold text-white/70">
              <span className="flex items-center gap-2">
                <Zap size={14} className="text-teal-400" />
                Decision Timeline
              </span>
              <span className="text-xs text-white/30 font-normal">latest 20</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {receipts.length === 0 ? (
              <div className="py-12 text-center font-mono text-sm text-white/25">
                No events yet — start the agent to populate
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-white/8 hover:bg-transparent">
                    <TableHead className="text-white/40 font-mono text-xs">TIME</TableHead>
                    <TableHead className="text-white/40 font-mono text-xs">ACTION</TableHead>
                    <TableHead className="text-white/40 font-mono text-xs">TARGET / MEMO</TableHead>
                    <TableHead className="text-white/40 font-mono text-xs text-right">AMOUNT</TableHead>
                    <TableHead className="text-white/40 font-mono text-xs">TX</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {receipts.slice(0, 20).map((r) => {
                    const m = parseMemo(r.memo);
                    return (
                      <TableRow
                        key={r.txHash + r.timestamp}
                        className="border-white/5 hover:bg-white/2 transition-colors"
                      >
                        <TableCell className="font-mono text-xs text-white/40 whitespace-nowrap">
                          {fmtDateTime(r.timestamp)}
                        </TableCell>
                        <TableCell>
                          {m.action === 'pay' ? (
                            <Badge variant="success">pay</Badge>
                          ) : m.action === 'decline' ? (
                            <Badge variant="destructive">decline</Badge>
                          ) : (
                            <Badge variant="ghost">?</Badge>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs max-w-xs">
                          <p className="text-teal-400/80 truncate">{m.target || '—'}</p>
                          {m.detail && (
                            <p className="text-white/30 truncate text-[10px] mt-0.5">{m.detail}</p>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-right whitespace-nowrap">
                          {m.action === 'pay' ? (
                            <span className="text-teal-400">${r.amount.toFixed(4)}</span>
                          ) : (
                            <span className="text-white/25">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {r.txHash ? (
                            <a
                              href={`${EXPLORER}/tx/${r.txHash}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 font-mono text-xs text-white/30 hover:text-teal-400 transition-colors"
                            >
                              {shortHash(r.txHash)}
                              <ExternalLink size={10} />
                            </a>
                          ) : (
                            <span className="text-white/20 text-xs font-mono">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {/* ── On-chain actions (latest 10, with links) ── */}
        <Card className="border-white/8 bg-[#0d1520]">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-mono font-semibold text-white/70">
              <ShieldCheck size={14} className="text-teal-400" />
              On-Chain Audit Log
              <span className="text-xs text-white/30 font-normal ml-auto">latest 10</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {receipts.length === 0 && (
              <p className="py-6 text-center font-mono text-sm text-white/25">No events</p>
            )}
            {receipts.slice(0, 10).map((r) => {
              const m = parseMemo(r.memo);
              return (
                <div
                  key={r.txHash + r.timestamp + 'log'}
                  className="flex items-center justify-between rounded-lg border border-white/5 bg-white/2 px-4 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${m.action === 'pay' ? 'bg-teal-400' : 'bg-red-400'}`} />
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-white/70 truncate">
                        <span className={m.action === 'pay' ? 'text-teal-400' : 'text-red-400'}>
                          {m.action}
                        </span>
                        {' · '}
                        {m.target || shortAddr(r.payer)}
                      </p>
                      <p className="font-mono text-[10px] text-white/25 truncate">{m.detail}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-xs text-white/30">{relTime(r.timestamp)}</span>
                    {r.txHash && (
                      <a
                        href={`${EXPLORER}/tx/${r.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 font-mono text-[10px] text-white/40 hover:border-teal-500/40 hover:text-teal-400 transition-colors"
                      >
                        Basescan <ExternalLink size={9} />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

      </main>

      {/* ── Footer ── */}
      <footer className="mx-auto max-w-7xl px-6 py-4 text-xs font-mono text-white/25 border-t border-white/5 mt-4">
        pay-gate · viem getLogs · Base Sepolia · ISR 60s ·{' '}
        {new Date().toLocaleTimeString('en-GB')}
      </footer>
    </div>
  );
}

// ─── StatCard (server-renderable) ─────────────────────────────────────────────

function StatCard({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <Card className="border-white/8 bg-[#0d1520]">
      <CardContent className="p-6">
        <div className="flex items-center gap-2 mb-3">
          {icon}
          <span className="text-xs font-mono text-white/40 uppercase tracking-wider">{label}</span>
        </div>
        <p className="text-2xl font-mono font-bold text-white">{value}</p>
        {sub && <p className="mt-1 text-xs font-mono text-white/30">{sub}</p>}
      </CardContent>
    </Card>
  );
}
