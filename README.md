# Pion

Pion (Pion Agent) is a **read-only** monitoring agent for token launches on the
**Elysium** network (Kinetiq's Hyperliquid L2, chain ID `99901`).

Pion scores creator wallets using rule-based factors, then an AI explains the result
in plain language. It never holds funds, never uses private keys, and never sends
transactions.

> **Status: Stage 1.** The project is scaffolded and can read the latest block from
> Elysium. Scoring, AI explanations, alerts and storage come in later stages.

## Requirements

- Node.js 20 or newer
- An Elysium RPC URL (for example from Alchemy)

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` (if `.env.local` does not exist yet) and set your RPC URL:

   ```bash
   ELYSIUM_RPC_URL=https://your-elysium-rpc-url
   ```

   `.env.local` is git-ignored, so your URL and API key stay on your machine.

## Run the dev server

```bash
npm run dev
```

Open http://localhost:3000. You should see the Pion logo, name, tagline, and a status
line with the latest Elysium block number.

If you change `.env.local`, stop the server (Ctrl+C) and start it again.

## Health check

`GET /api/health` returns the chain ID reported by the RPC, the latest block number,
and a timestamp. If `ELYSIUM_RPC_URL` is missing or the RPC call fails, it returns
`ok: false` with a clear error message.

## Project structure

```
app/
  api/health/route.ts   Health check: reads chain ID and latest block from Elysium
  page.tsx              Homepage
  status-line.tsx       Client component that calls /api/health
lib/
  chain.ts              Elysium chain definition and read-only viem client
  tools/                (later) on-chain data tools
  scoring/              (later) rule-based wallet scoring
  agent/                (later) AI explanations
public/
  pion-logo.svg
```
