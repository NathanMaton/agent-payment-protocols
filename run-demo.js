/**
 * Real payment demo client.
 * Runs all three protocols with actual on-chain USDC transfers.
 *
 * Setup:
 *   cp .env.example .env
 *   # Fill in PRIVATE_KEY and set NETWORK=testnet (or mainnet)
 *   node run-demo.js
 *
 * Cost: ~$0.04 USDC + ~$0.003 ETH in gas fees
 */

require('dotenv').config();
const { sendUSDC, CHAIN, IS_MAINNET } = require('./lib/payments');
const { MandateIssuer } = require('./lib/issuer');

const SERVER = process.env.SERVER_URL || 'http://localhost:3000';
const PRIVATE_KEY = process.env.PRIVATE_KEY;
const RECIPIENT = '0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00';

if (!PRIVATE_KEY) {
  console.error('Error: PRIVATE_KEY not set in .env');
  console.error('Copy .env.example to .env and add your private key.');
  process.exit(1);
}

async function post(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

// ─────────────────────────────────────────────
// x402: Pay per request with on-chain proof
// ─────────────────────────────────────────────
async function runX402(reportToken) {
  console.log('\n' + '═'.repeat(55));
  console.log('  x402 — HTTP 402 Pay-Per-Request');
  console.log('═'.repeat(55));
  console.log('  This x402 request purchases an article.');

  // Step 1: Request → get 402
  console.log('\n[1] GET /x402/fact (no payment)...');
  const res1 = await fetch(`${SERVER}/x402/fact`, { headers: { 'X-Report-Token': reportToken } });
  const req402 = await res1.json();
  console.log(`    → 402. Need: ${req402.accepts[0].maxAmountRequired} USDC units to ${req402.accepts[0].payToAddress}`);

  // Step 2: Send real USDC
  console.log('\n[2] Sending $0.01 USDC on-chain...');
  const { hash, from } = await sendUSDC(PRIVATE_KEY, RECIPIENT, 10000);

  // Brief wait for RPC propagation before server verifies
  await new Promise(r => setTimeout(r, 4000));

  // Step 3: Build X-Payment proof and retry
  const proof = Buffer.from(JSON.stringify({
    scheme: 'exact',
    network: req402.accepts[0].network,
    payload: { from, to: RECIPIENT, amount: '10000', txHash: hash },
  })).toString('base64');

  console.log('\n[3] Retrying with X-Payment header...');
  const res2 = await fetch(`${SERVER}/x402/fact`, {
    headers: { 'X-Payment': proof, 'X-Report-Token': reportToken },
  });
  const data = await res2.json();
  console.log(`    → ${res2.status}`);
  if (res2.ok) {
    console.log(`\n    Title: "${data.title}"`);
    console.log(`    Article: ${data.articleUrl}`);
    console.log(`    TxHash: ${data.txHash}`);
  } else {
    throw new Error(`x402 failed: ${data.error} — ${data.reason}`);
  }
}

// ─────────────────────────────────────────────
// MPP: Fund session once, stream calls
// ─────────────────────────────────────────────
async function runMPP(reportToken) {
  console.log('\n' + '═'.repeat(55));
  console.log('  MPP — Pre-Funded Session');
  console.log('═'.repeat(55));
  console.log('  This MPP request funds two AI inference calls: summarize');
  console.log('  an article as text input, then analyze it for sentiment');
  console.log('  and recommended actions.');

  const BUDGET = 0.02; // $0.02 = 20,000 USDC units (exactly 2 tasks × $0.01)
  const BUDGET_UNITS = 20000;

  // Step 1: Fund the session with a single on-chain tx
  console.log(`\n[1] Funding session with $${BUDGET} USDC on-chain...`);
  const { hash: fundingTxHash, from } = await sendUSDC(PRIVATE_KEY, RECIPIENT, BUDGET_UNITS);

  await new Promise(r => setTimeout(r, 4000));

  // Step 2: Create session (server verifies the funding tx)
  console.log('\n[2] Creating MPP session (server verifies funding tx)...');
  const { status, data: session } = await post(`${SERVER}/mpp/sessions`, {
    agentId: 'demo-agent',
    spendingLimit: BUDGET,
    reportToken,
    fundingTxHash,
    paymentMethod: {
      provider: 'Tempo',
      type: 'stablecoin',
      token: 'USDC',
      network: IS_MAINNET ? 'base' : 'base-sepolia',
      walletAddress: from,
    },
  });

  if (status !== 201) throw new Error(`Session creation failed: ${session.error} — ${session.reason}`);
  console.log(`    → Session: ${session.sessionToken}`);
  console.log(`    → Funded: $${session.spendingLimit} via ${fundingTxHash}`);
  console.log(`    → Results: ${session.sessionUrl}`);

  // Step 3: Stream calls within session (no on-chain tx per call)
  console.log('\n[3] Running 2 tasks (each $0.01, debited from session)...\n');
  const tasks = [
    { type: 'summarize', input: 'The agent economy is changing how software pays for software.' },
    { type: 'analyze',   input: 'Analyze the article for sentiment and recommended actions.' },
  ];

  for (const task of tasks) {
    const { status: s, data: d } = await post(
      `${SERVER}/mpp/task`, task,
      { 'mpp-session-token': session.sessionToken }
    );
    const icon = s === 200 ? '  ' : 'X ';
    const result = s === 200 ? JSON.stringify(d.result).slice(0, 55) : d.error;
    console.log(`  ${icon} ${task.type.padEnd(12)} ${d.cost?.padStart(6) || 'blocked'}   ${result}`);
  }
}

// ─────────────────────────────────────────────
// AP2: Sign Cart Mandate, pay, merchant verifies
// ─────────────────────────────────────────────
async function runAP2(reportToken) {
  console.log('\n' + '═'.repeat(55));
  console.log('  AP2 — Verifiable Credential Mandates');
  console.log('═'.repeat(55));
  console.log('  This AP2 payment purchases two articles.');

  const wallet = new MandateIssuer('demo-user');

  // Step 1: Initiate checkout
  console.log('\n[1] Initiating checkout...');
  const { data: checkout } = await post(`${SERVER}/ap2/checkout/initiate`, {
    itemIds: ['fact-001', 'fact-002'],
  });
  console.log(`    Cart: $${checkout.cart.totalAmount} — ${checkout.cart.items.map(i => i.name).join(', ')}`);

  // Step 2: Pay on-chain
  const totalUnits = checkout.paymentInstructions.amountUnits;
  console.log(`\n[2] Sending $${checkout.cart.totalAmount} USDC on-chain for cart...`);
  const { hash: paymentTxHash, from } = await sendUSDC(PRIVATE_KEY, RECIPIENT, totalUnits);

  // Step 3: Sign mandates (includes the tx hash)
  console.log('\n[3] Signing Cart Mandate + Payment Mandate...');
  const cartMandate = wallet.issueCartMandate({ ...checkout.cart, agentId: 'demo-agent' });
  const paymentMandate = wallet.issuePaymentMandate({
    cartMandateId: cartMandate.id,
    agentId: 'demo-agent',
    paymentMethod: {
      type: 'stablecoin',
      token: 'USDC',
      network: IS_MAINNET ? 'base' : 'base-sepolia',
      walletAddress: from,
      txHash: paymentTxHash, // on-chain proof embedded in the mandate
    },
  });
  console.log(`    Cart Mandate: ${cartMandate.id}`);
  console.log(`    Payment tx:   ${paymentTxHash}`);

  await new Promise(r => setTimeout(r, 4000));

  // Step 4: Submit to merchant (server verifies both mandate sig + on-chain tx)
  console.log('\n[4] Submitting mandates to merchant...');
  const { status, data: order } = await post(`${SERVER}/ap2/checkout/complete`, {
    cartMandate,
    paymentMandate,
    reportToken,
  });

  if (status === 200) {
    console.log(`    → Order ${order.orderId} fulfilled`);
    console.log(`    → Charged: $${order.totalCharged} | Mandates verified: cart + payment`);
    console.log(`    → Read content: ${order.orderUrl}`);
  } else {
    throw new Error(`AP2 checkout failed: ${order.error} — ${order.reason}`);
  }
}

// ─────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────
async function main() {
  console.log('\n' + '█'.repeat(55));
  console.log('  REAL PAYMENT PROTOCOLS DEMO');
  console.log(`  Network: ${CHAIN.name}`);
  console.log(`  Total cost: ~$0.05 USDC + gas`);
  console.log('█'.repeat(55));

  // Start demo session
  const { reportToken } = await fetch(`${SERVER}/api/start`, { method: 'POST' }).then(r => r.json());
  console.log(`\nReport token: ${reportToken}`);
  console.log(`Report:       ${SERVER}/report/${reportToken}`);

  await runX402(reportToken);
  await runMPP(reportToken);
  await runAP2(reportToken);

  // Final report
  const report = await fetch(`${SERVER}/report/${reportToken}?json=1`).then(r => r.json());
  const reportUrl = `${SERVER}/report/${reportToken}`;

  console.log('\n' + '█'.repeat(55));
  console.log('  YOUR DEMO REPORT');
  console.log('█'.repeat(55));
  console.log(`\n  ${reportUrl}\n`);
  console.log('█'.repeat(55));

  console.log(`\nProgress: ${report.progress}`);
  for (const [p, d] of Object.entries(report.protocols)) {
    if (d) console.log(`  ✓ ${p.padEnd(6)} — txHash: ${d.txHash || d.fundingTxHash || '(session)'}`);
  }
  if (report.comparison) {
    console.log(`\nKey insight: ${report.comparison.keyInsight}`);
  }

  console.log('\n' + '─'.repeat(55));
  console.log(`  Open your report: ${reportUrl}`);
  console.log('─'.repeat(55));
}

main().catch(err => {
  console.error('\nDemo failed:', err.message);
  process.exit(1);
});
