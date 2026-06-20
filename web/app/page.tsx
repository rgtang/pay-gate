/**
 * Landing page — static Server Component.
 * No fetch, no client JS. Pure marketing copy for judges.
 */

import Link from 'next/link';
import { Brain, Zap, ShieldCheck, GitFork, ExternalLink, ArrowRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

// ─── Content (edit freely) ────────────────────────────────────────────────────

const ONE_LINER =
  'An AI agent that autonomously pays for API access — and records every decision, including rejections, immutably on-chain.';

const GITHUB_URL = 'https://github.com/rgtang/pay-gate';

const STEPS = [
  {
    icon: Brain,
    title: 'LLM Decides',
    desc: 'Every 30 s the agent feeds market signals to DeepSeek. Function Calling returns a structured pay / decline verdict with reasoning.',
  },
  {
    icon: Zap,
    title: 'x402 Executes',
    desc: 'If approved, the agent signs a USDC micropayment via EIP-3009 and unlocks the x402-gated endpoint — no human in the loop.',
  },
  {
    icon: ShieldCheck,
    title: 'Both Outcomes Recorded',
    desc: 'Pay AND decline are written to PaymentReceipt.sol on Base Sepolia. The on-chain log is tamper-proof and queryable by anyone.',
  },
] as const;

const TECH_TAGS = [
  { label: 'Base Sepolia', color: 'text-blue-400  border-blue-400/30  bg-blue-400/8' },
  { label: 'x402 Protocol', color: 'text-teal-400  border-teal-400/30  bg-teal-400/8' },
  { label: 'DeepSeek LLM', color: 'text-violet-400 border-violet-400/30 bg-violet-400/8' },
  { label: 'viem',          color: 'text-teal-400  border-teal-400/30  bg-teal-400/8' },
  { label: 'Next.js 15',    color: 'text-white/60  border-white/15     bg-white/5' },
  { label: 'Telegram Bot',  color: 'text-sky-400   border-sky-400/30   bg-sky-400/8' },
] as const;

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function LandingPage() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#080c10] text-[#c8daea]">

      {/* Background grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          backgroundImage: `
            linear-gradient(rgba(20,184,166,0.07) 1px, transparent 1px),
            linear-gradient(90deg, rgba(20,184,166,0.07) 1px, transparent 1px)
          `,
          backgroundSize: '56px 56px',
        }}
      />

      {/* Radial glow */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(20,184,166,0.12) 0%, transparent 70%)',
        }}
      />

      {/* ── Nav ── */}
      <nav className="relative z-10 mx-auto flex max-w-5xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2">
          {/* Logo placeholder — replace with <Image src="/logo.png"> when available */}
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-500/20 font-mono text-sm font-bold text-teal-400">
            P
          </div>
          <span className="font-mono text-sm font-semibold text-teal-400 cursor-blink">
            PAY-GATE
          </span>
        </div>

        <div className="flex items-center gap-3">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-xs text-white/50 transition-colors hover:border-white/20 hover:text-white/80"
          >
            <GitFork size={13} />
            GitHub
          </a>
          <Link
            href="/dashboard"
            className="flex items-center gap-1.5 rounded-md bg-teal-500/15 border border-teal-500/30 px-3 py-1.5 font-mono text-xs text-teal-400 transition-colors hover:bg-teal-500/25"
          >
            Dashboard <ArrowRight size={12} />
          </Link>
        </div>
      </nav>

      {/* ── Hero ── */}
      <section className="relative z-10 mx-auto max-w-5xl px-6 pb-16 pt-20 text-center">

        {/* Hackathon badge */}
        <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-teal-500/25 bg-teal-500/8 px-4 py-1.5 font-mono text-xs text-teal-400">
          <span className="h-1.5 w-1.5 rounded-full bg-teal-400 live-dot" />
          AI × Web3 · HACKCAMP W2
        </div>

        {/* Title */}
        <h1 className="mb-6 text-5xl font-light leading-tight tracking-tight text-white md:text-6xl lg:text-7xl">
          Payments that{' '}
          <span
            className="font-semibold text-teal-400"
            style={{ textShadow: '0 0 48px rgba(20,184,166,0.4)' }}
          >
            think
          </span>
        </h1>

        {/* One-liner */}
        <p className="mx-auto mb-10 max-w-2xl text-lg leading-relaxed text-white/55">
          {ONE_LINER}
        </p>

        {/* CTA buttons */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-lg bg-teal-500 px-6 py-3 font-mono text-sm font-semibold text-[#080c10] shadow-lg shadow-teal-500/20 transition-all hover:bg-teal-400 hover:shadow-teal-400/30"
          >
            Open Dashboard <ArrowRight size={15} />
          </Link>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-white/5 px-6 py-3 font-mono text-sm text-white/60 transition-colors hover:border-white/25 hover:text-white/90"
          >
            <GitFork size={15} />
            GitHub
          </a>
        </div>
      </section>

      {/* ── How it works ── */}
      <section className="relative z-10 mx-auto max-w-5xl px-6 pb-20">
        <p className="mb-10 text-center font-mono text-xs uppercase tracking-widest text-white/25">
          // how it works
        </p>

        <div className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            return (
              <div
                key={i}
                className="relative rounded-xl border border-white/8 bg-[#0d1520] p-6 transition-colors hover:border-teal-500/20"
              >
                {/* Step number */}
                <span className="absolute right-4 top-4 font-mono text-xs text-white/15">
                  0{i + 1}
                </span>

                {/* Icon */}
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-teal-500/12 text-teal-400">
                  <Icon size={20} />
                </div>

                <h3 className="mb-2 font-mono text-sm font-semibold text-white">
                  {step.title}
                </h3>
                <p className="text-sm leading-relaxed text-white/45">{step.desc}</p>
              </div>
            );
          })}
        </div>

        {/* Connector hint */}
        <div className="mt-6 flex items-center justify-center gap-2 font-mono text-xs text-white/20">
          <span>agent loop</span>
          <span>→</span>
          <span>on-chain</span>
          <span>→</span>
          <span>dashboard</span>
        </div>
      </section>

      {/* ── Tech stack badges ── */}
      <section className="relative z-10 mx-auto max-w-5xl px-6 pb-20">
        <p className="mb-6 text-center font-mono text-xs uppercase tracking-widest text-white/25">
          // built with
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {TECH_TAGS.map((t) => (
            <span
              key={t.label}
              className={`inline-flex items-center rounded-md border px-3 py-1 font-mono text-xs ${t.color}`}
            >
              {t.label}
            </span>
          ))}
        </div>
      </section>

      {/* ── Footer ── */}
      <footer className="relative z-10 border-t border-white/6 px-6 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <p className="font-mono text-xs text-white/25">
            HACKCAMP W2 · pay-gate · Base Sepolia testnet
          </p>
          <Link
            href="/dashboard"
            className="flex items-center gap-1 font-mono text-xs text-teal-400/70 transition-colors hover:text-teal-400"
          >
            Live Dashboard <ExternalLink size={11} />
          </Link>
        </div>
      </footer>

    </main>
  );
}
