/**
 * Unified Payment Protocols Demo Server
 * Hosts x402, MPP, and AP2 demos on a single port.
 * Real USDC on Base mainnet. Requires PRIVATE_KEY and NETWORK=mainnet in .env.
 */

require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Shared in-memory state
app.locals.demos = new Map();    // reportToken -> progress
app.locals.sessions = new Map(); // MPP sessions
app.locals.orders = new Map();   // AP2 orders

// --- Routes ---
app.use('/x402', require('./routes/x402'));
app.use('/mpp',  require('./routes/mpp'));
app.use('/ap2',  require('./routes/ap2'));
app.use('/report', require('./routes/report'));

// POST /api/start — get a report token to track progress across all three protocols
app.post('/api/start', (req, res) => {
  const reportToken = `report_${crypto.randomBytes(8).toString('hex')}`;
  app.locals.demos.set(reportToken, { startedAt: new Date().toISOString() });
  res.json({
    reportToken,
    message: 'Demo session started. Use this token as X-Report-Token header in all requests.',
    nextStep: 'GET /agent-guide for step-by-step instructions',
    report: `/report/${reportToken}`,
  });
});

// GET /api/status/:token — check progress
app.get('/api/status/:token', (req, res) => {
  const demo = app.locals.demos.get(req.params.token);
  if (!demo) return res.status(404).json({ error: 'Token not found' });
  const completed = ['x402', 'mpp', 'ap2'].filter(p => demo[p]?.completed);
  res.json({
    progress: `${completed.length}/3`,
    completed,
    remaining: ['x402', 'mpp', 'ap2'].filter(p => !demo[p]?.completed),
  });
});

// GET /agent-guide — machine-readable instructions for AI agents
app.get('/agent-guide', (req, res) => {
  const wantsJson = req.headers.accept?.includes('application/json') || req.query.json;
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const guide = {
    title: 'AI Agent Payment Protocols — Demo Guide',
    description: 'Test x402, MPP, and AP2 with real USDC on Base mainnet. Total cost: ~$0.05 USDC + ~$0.003 ETH in gas.',
    simulation: {
      real: 'USDC transfers on Base mainnet, on-chain transaction verification, Ed25519 mandate signing for AP2',
      simulated: 'The services being purchased: x402 article (hardcoded demo content), MPP inference results (fixed strings — not real LLM calls), AP2 articles (same hardcoded content), AP2 DIDs (ephemeral keypair per session — no persistent DID resolver)',
      whyItMatters: 'The payment mechanics are production-grade. The content/services are placeholders so you can test the protocols without building real services.',
    },
    prerequisites: {
      wallet: 'A Base mainnet wallet with a private key (any EVM wallet)',
      usdc: 'At least $0.05 USDC on Base mainnet (x402: $0.01, MPP: $0.02, AP2: $0.02)',
      gas: 'A small amount of ETH on Base for gas (~$0.003 total for 3-4 txs)',
      bridge: 'bridge.base.org or Coinbase to get USDC/ETH on Base',
    },
    steps: {
      start: {
        description: 'Create a demo session to track your progress and generate a comparison report',
        request: { method: 'POST', url: `${baseUrl}/api/start` },
        saveAs: 'reportToken (from response)',
      },
      x402: {
        description: 'HTTP 402 pay-per-request. Send $0.01 USDC on Base, include tx hash as proof, get the resource.',
        step1: {
          description: 'Request the resource (will get 402 with payment requirements)',
          request: { method: 'GET', url: `${baseUrl}/x402/fact`, headers: { 'X-Report-Token': '<reportToken>' } },
          expect: '402 with payment requirements in body',
        },
        step2: {
          description: 'Send $0.01 USDC (10000 units) on Base mainnet to 0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00',
          action: 'broadcast USDC transfer on Base, save txHash',
        },
        step3: {
          description: 'Build payment proof with real txHash and retry',
          proofFormat: {
            scheme: 'exact',
            network: 'base',
            payload: { from: '0xYourWallet', to: '0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00', amount: '10000', txHash: '<real tx hash from step 2>' },
          },
          request: {
            method: 'GET',
            url: `${baseUrl}/x402/fact`,
            headers: { 'X-Payment': 'base64(JSON.stringify(proofFormat))', 'X-Report-Token': '<reportToken>' },
          },
          expect: '200 with article content, articleUrl, and reportUrl',
        },
      },
      mpp: {
        description: 'Pre-funded session. Send $0.02 USDC once, make 2 task calls at $0.01 each — no on-chain tx per call.',
        step1: {
          description: 'Send $0.02 USDC (20000 units) on Base mainnet to 0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00',
          action: 'broadcast USDC transfer on Base, save fundingTxHash',
        },
        step2: {
          description: 'Create session — server verifies the funding tx on-chain',
          request: {
            method: 'POST',
            url: `${baseUrl}/mpp/sessions`,
            body: {
              agentId: 'your-agent-id',
              spendingLimit: 0.02,
              reportToken: '<reportToken>',
              fundingTxHash: '<real tx hash from step 1>',
              paymentMethod: { provider: 'Base', type: 'stablecoin', token: 'USDC', network: 'base', walletAddress: '0xYourWallet' },
            },
          },
          saveAs: 'sessionToken (from response)',
        },
        step3: {
          description: 'Make 2 task calls within the session (each $0.01, no on-chain tx)',
          request: {
            method: 'POST',
            url: `${baseUrl}/mpp/task`,
            headers: { 'mpp-session-token': '<sessionToken>' },
            body: { type: 'summarize', input: 'The future of agent payments is here.' },
          },
          expect: '200 with result, updated balance, and reportUrl',
        },
      },
      ap2: {
        description: 'Verifiable Credential mandates. Pay on-chain, embed tx hash in signed VC, merchant verifies both.',
        codeExample: `
// Run this Node.js code to complete the AP2 flow:
const { MandateIssuer } = require('./lib/issuer'); // or copy from ${baseUrl}/lib/issuer.js

const wallet = new MandateIssuer('your-user-id');

// Step 1: Initiate checkout (get cart + payment instructions)
const { cart, paymentInstructions } = await fetch('${baseUrl}/ap2/checkout/initiate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ itemIds: ['fact-001', 'fact-002'] })
}).then(r => r.json());

// Step 2: Send paymentInstructions.amountUnits USDC on Base mainnet
//         Save the tx hash as paymentTxHash

// Step 3: Sign mandates (embed real tx hash)
const cartMandate = wallet.issueCartMandate({ ...cart, agentId: 'your-agent' });
const paymentMandate = wallet.issuePaymentMandate({
  cartMandateId: cartMandate.id,
  paymentMethod: { type: 'stablecoin', token: 'USDC', network: 'base',
                   walletAddress: '0xYourWallet', txHash: '<paymentTxHash>' },
  agentId: 'your-agent',
});

// Step 4: Submit — server verifies mandate signature + on-chain tx
const order = await fetch('${baseUrl}/ap2/checkout/complete', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ cartMandate, paymentMandate, reportToken: '<reportToken>' })
}).then(r => r.json());
// order.reportUrl has your full comparison report
`,
      },
      report: {
        description: 'Get your full comparison report after completing all three',
        request: { method: 'GET', url: `${baseUrl}/report/<reportToken>` },
        expect: 'JSON comparison of all three protocols with key tradeoffs',
      },
    },
  };

  if (wantsJson) return res.json(guide);

  // Human-readable version
  res.type('text').send(`AGENT PAYMENT PROTOCOLS — DEMO GUIDE
${baseUrl}
=====================================

WHAT'S REAL vs SIMULATED
  Real:      USDC transfers on Base mainnet, on-chain tx verification, Ed25519 mandate signing
  Simulated: The services — x402 article (hardcoded), MPP inference results (fixed strings,
             not real LLM calls), AP2 articles (same hardcoded content), AP2 DIDs (ephemeral
             keypair per run — no persistent DID resolver)
  Why:       Payment mechanics are production-grade. Content is a placeholder so you can test
             the protocols without building real services first.

──────────────────────────────────────

PREREQUISITES — real payments, real money
  - A Base mainnet wallet with a private key
  - At least $0.05 USDC on Base (x402: $0.01, MPP: $0.02, AP2: $0.02)
  - A small amount of ETH on Base for gas (~$0.003 total)
  - Bridge at bridge.base.org or buy on Coinbase

STEP 0 — Start a demo session
  POST ${baseUrl}/api/start
  → Save the reportToken. Each API response also returns reportUrl.

──────────────────────────────────────

x402 — HTTP 402 Pay-Per-Request ($0.01)
  Send USDC on Base, include tx hash as proof, get the resource.

  1. GET ${baseUrl}/x402/fact  [X-Report-Token: <token>]
     → Returns 402 with payment requirements

  2. Send $0.01 USDC (10000 units) on Base mainnet to:
     0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00
     Save the tx hash.

  3. Build X-Payment header:
     base64(JSON.stringify({
       scheme: "exact", network: "base",
       payload: { from: "0xYourWallet", to: "0xBB0E...", amount: "10000", txHash: "<real hash>" }
     }))

  4. GET ${baseUrl}/x402/fact  [X-Payment: <proof>]  [X-Report-Token: <token>]
     → Returns 200 with article + articleUrl + reportUrl

──────────────────────────────────────

MPP — Pre-Funded Session ($0.02 total, $0.01/call)
  One on-chain tx funds the budget. Calls are virtual debits.

  1. Send $0.02 USDC (20000 units) on Base mainnet to:
     0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00
     Save the tx hash as fundingTxHash.

  2. POST ${baseUrl}/mpp/sessions
     Body: { agentId, spendingLimit: 0.02, reportToken: "<token>",
             fundingTxHash: "<real hash>",
             paymentMethod: { provider: "Base", type: "stablecoin", token: "USDC", network: "base" } }
     → Save sessionToken

  3. POST ${baseUrl}/mpp/task  [mpp-session-token: <sessionToken>]
     Body: { type: "summarize", input: "your text" }
     → Call 2 times (summarize + analyze). Each debits $0.01 from session. Returns reportUrl.

──────────────────────────────────────

AP2 — Verifiable Credential Mandates ($0.02)
  Pay on-chain, embed tx hash in signed VC, merchant verifies both.

  Requires the MandateIssuer class from lib/issuer.js
  Source: ${baseUrl}/lib/issuer-source

  1. POST ${baseUrl}/ap2/checkout/initiate  { itemIds: ["fact-001","fact-002"] }
     → Get cart + paymentInstructions.amountUnits
  2. Send amountUnits USDC on Base mainnet, save tx hash
  3. Sign CartMandate + PaymentMandate (embed txHash in paymentMethod)
  4. POST ${baseUrl}/ap2/checkout/complete  { cartMandate, paymentMandate, reportToken }
     → Returns order + content + reportUrl

  See ${baseUrl}/agent-guide?json=1 for full code example.

──────────────────────────────────────

REPORT
  GET ${baseUrl}/report/<reportToken>
  → Full comparison once all three are done.
  → Add ?json=1 for raw JSON.
  → reportUrl is also returned by every API endpoint.
`);
});

// GET /lib/issuer-source — let agents download the issuer module
app.get('/lib/issuer-source', (req, res) => {
  res.sendFile(path.join(__dirname, 'lib', 'issuer.js'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\nPayment Protocols Demo running on http://localhost:${PORT}`);
  console.log(`\n  Landing page:  http://localhost:${PORT}/`);
  console.log(`  Agent guide:   http://localhost:${PORT}/agent-guide`);
  console.log(`  Start demo:    POST http://localhost:${PORT}/api/start\n`);
});
