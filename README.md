# pay-gate — AI × Web3 Payment Agent

> Hackathon W2 project: an autonomous LLM agent that evaluates market signals, executes x402 micropayments, and records every decision on-chain.

## Architecture

```
agent/          ← Node + TypeScript + tsx (local)
  index.ts      main loop: signal → LLM → pay → on-chain receipt → notify
  llm.ts        OpenAI-compatible Function Calling wrapper (DeepSeek default)
  x402.ts       x402 payment protocol client
  receipt.ts    viem: write PaymentReceipt events to Base Sepolia
  notify.ts     Telegram alerts (Day 4; console.log stub for now)

web/            ← Next.js 15 App Router (Vercel)
  app/page.tsx           Landing: positioning + how-it-works
  app/dashboard/page.tsx Live receipt feed via viem getLogs

contracts/
  PaymentReceipt.sol     Deploy manually via Remix (not in build chain)
```

## Quick Start

### Agent

```bash
cd agent
cp .env.example .env        # fill in your keys
npm install
npm run dev                 # tsx watch mode
```

### Web

```bash
cd web
cp .env.example .env.local  # fill in RPC URL + contract address
npm install
npm run dev
```

## Environment Variables

See `agent/.env.example` for the full list. Key variables:

| Variable | Description |
|---|---|
| `LLM_BASE_URL` | OpenAI-compatible base URL (DeepSeek: `https://api.deepseek.com`) |
| `LLM_API_KEY` | Your LLM API key |
| `LLM_MODEL` | Model name (e.g. `deepseek-chat`) |
| `RPC_URL` | Base Sepolia RPC endpoint |
| `WALLET_PRIVATE_KEY` | **Testnet only** — never use a mainnet key |
| `CONTRACT_ADDRESS` | Deployed PaymentReceipt contract address |

## Day-by-Day Plan

- **D1**: Project scaffold + LLM loop + mock /paid-mock endpoint ← *you are here*
- **D2**: Deploy PaymentReceipt.sol via Remix, wire receipt.ts
- **D3**: x402.ts real payment flow, Dashboard reads getLogs
- **D4**: Telegram alerts, polish, Vercel deploy

## Red Lines

- Testnet only. Never configure a mainnet private key.
- `.env` is git-ignored. Only commit `.env.example`.
