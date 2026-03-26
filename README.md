# Agent Payment Protocols — Live Demo

Side-by-side demos of the three leading AI agent payment protocols using **real USDC on Base mainnet**.

Live demo: https://agent-payment-protocols-demo.onrender.com

## The Three Protocols

| | x402 | MPP | AP2 |
|---|---|---|---|
| **Origin** | Coinbase + Cloudflare | Stripe + Tempo | Google + 60 orgs |
| **Model** | Pay-per-request | Pre-authorized session | Verifiable Credential mandates |
| **Rails** | On-chain USDC (Base) | USDC on Base | On-chain USDC (Base) |
| **Auth** | Tx hash in `X-Payment` header | Session token | Signed VC "Cart Mandate" |
| **Best for** | Permissionless APIs, micropayments | Agent workflows with budget caps | High-value purchases, compliance |

## What's Real vs Simulated

**Real:** USDC transfers on Base mainnet, on-chain transaction verification, Ed25519 mandate signing (AP2)

**Simulated:** The services being purchased — articles (hardcoded), MPP inference results (fixed strings, not real LLM calls), AP2 DIDs (ephemeral keypair per session, no persistent DID resolver)

The payment mechanics are production-grade. The content is a placeholder so you can test the protocols without building real services.

## Quick Start

**Prerequisites:** A wallet with ~$0.05 USDC + a small amount of ETH on Base mainnet for gas.

```bash
npm install

# Copy and fill in your private key + set NETWORK=mainnet
cp .env.example .env

# Start the demo server
node server.js

# In another terminal — run all three protocols end to end
node run-demo.js
```

The demo costs ~$0.05 USDC per run (x402: $0.01, MPP: $0.02, AP2: $0.02) plus ~$0.003 ETH in gas.

Get USDC/ETH on Base: [bridge.base.org](https://bridge.base.org) or buy directly on Coinbase.

## How Each Protocol Works

### x402 — HTTP 402 Pay-Per-Request
1. Client requests a resource, gets `402 Payment Required` with payment instructions
2. Client sends USDC on-chain, saves the tx hash
3. Client retries with `X-Payment: base64(proof)` header
4. Server verifies the tx on-chain and delivers the resource
5. No accounts, no API keys — the tx hash is the credential

### MPP — Pre-Funded Session
1. Client sends USDC to fund a session budget ($0.02)
2. Server verifies the funding tx on-chain, issues a session token
3. Client includes `mpp-session-token` header on all subsequent calls
4. Each call debits $0.01 from the session — no on-chain tx per call
5. Best for agents making many calls to the same provider

### AP2 — Verifiable Credential Mandates
1. Client initiates checkout, gets cart + payment instructions
2. Client sends USDC on-chain, saves the tx hash
3. Client's wallet signs a **Cart Mandate** (VC with exact items + price)
4. Client signs a **Payment Mandate** (embeds the on-chain tx hash)
5. Merchant verifies both the signature and the on-chain payment
6. Non-repudiable proof: the mandate proves *what* was authorized, not just that money moved

## API

```
GET  /                         # Landing page
GET  /agent-guide              # Instructions for LLM agents (plain text)
GET  /agent-guide?json=1       # Instructions (JSON)
POST /api/start                # Start a demo session → { reportToken }

GET  /x402/fact                # Request article (returns 402 or 200)
GET  /mpp/sessions             # Create pre-funded session
POST /mpp/task                 # Run task against session
POST /ap2/checkout/initiate    # Start AP2 checkout
POST /ap2/checkout/complete    # Submit mandates + complete purchase

GET  /report/:token            # View demo report (HTML)
GET  /report/:token?json=1     # View demo report (JSON)
GET  /lib/issuer-source        # AP2 MandateIssuer source (for LLM agents)
```

## Repo Structure

```
server.js          # Main Express server + agent guide endpoint
run-demo.js        # CLI client — runs all three protocols end to end
lib/
  payments.js      # sendUSDC(), verifyUSDCTransfer() via viem
  issuer.js        # AP2 MandateIssuer + verifyMandate (Ed25519)
routes/
  x402.js          # x402 protocol routes
  mpp.js           # MPP protocol routes
  ap2.js           # AP2 protocol routes
  report.js        # Demo report page
public/
  index.html       # Landing page
```

## Deploy

Render (free tier):
1. Push this repo to GitHub
2. Create a new Web Service on [render.com](https://render.com)
3. Set env var: `NETWORK=mainnet`
4. Build command: `npm install` | Start command: `node server.js`
