/**
 * x402 Client — Paying Agent
 *
 * Demonstrates the full x402 request-pay-retry loop.
 *
 * In production:
 *   - Step 2 uses ethers.js or viem to sign + broadcast a USDC transfer on Base
 *   - The tx hash is the payment proof
 *   - A facilitator service can optionally be used for synchronous settlement
 */

const SERVER = 'http://localhost:3001';

/**
 * Mock: sign and broadcast a USDC transfer on Base.
 * In production: use viem or ethers.js to send an ERC-20 transfer.
 */
async function payOnChain(requirements) {
  const { payToAddress, maxAmountRequired, network, extra } = requirements.accepts[0];

  console.log('\n  [wallet] Signing USDC transfer...');
  console.log(`    to:      ${payToAddress}`);
  console.log(`    amount:  ${parseInt(maxAmountRequired) / 10 ** extra.decimals} ${extra.symbol}`);
  console.log(`    network: ${network}`);

  // Simulate broadcast delay
  await new Promise((r) => setTimeout(r, 300));

  const mockTxHash = '0x' + 'a1b2c3d4e5f6'.repeat(5).slice(0, 64);
  console.log(`    txHash:  ${mockTxHash} (mocked)`);

  // Build the payment proof object (x402 spec format)
  const paymentProof = {
    scheme: 'exact',
    network,
    payload: {
      from: '0x742d35Cc6634C0532925a3b844Bc454e4438f44e', // agent's wallet
      to: payToAddress,
      amount: maxAmountRequired,
      txHash: mockTxHash,
    },
  };

  // Encode as base64 for the X-Payment header
  return Buffer.from(JSON.stringify(paymentProof)).toString('base64');
}

async function fetchWithPayment(url) {
  console.log(`\n${'='.repeat(55)}`);
  console.log('  x402 PROTOCOL DEMO');
  console.log(`${'='.repeat(55)}`);

  // --- Step 1: Initial request (no payment) ---
  console.log(`\n[1] GET ${url}`);
  const firstResponse = await fetch(url);
  console.log(`    -> ${firstResponse.status} ${firstResponse.statusText}`);

  if (firstResponse.status !== 402) {
    const data = await firstResponse.json();
    console.log('Unexpected response:', data);
    return;
  }

  const requirements = await firstResponse.json();
  const req = requirements.accepts[0];
  console.log(`    -> Payment required: ${parseInt(req.maxAmountRequired) / 10 ** req.extra.decimals} ${req.extra.symbol}`);
  console.log(`       on ${req.network} to ${req.payToAddress}`);

  // --- Step 2: Pay on-chain ---
  console.log('\n[2] Paying on-chain...');
  const paymentHeader = await payOnChain(requirements);

  // --- Step 3: Retry with payment proof ---
  console.log('\n[3] Retrying with X-Payment header...');
  const secondResponse = await fetch(url, {
    headers: { 'X-Payment': paymentHeader },
  });
  console.log(`    -> ${secondResponse.status} ${secondResponse.statusText}`);

  if (secondResponse.ok) {
    const data = await secondResponse.json();
    console.log('\n[4] Resource delivered:');
    console.log(JSON.stringify(data, null, 4));
  } else {
    const err = await secondResponse.json();
    console.log('Payment rejected:', err);
  }
}

fetchWithPayment(`${SERVER}/api/weather`).catch(console.error);
