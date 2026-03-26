/**
 * x402 Server — Protected API
 *
 * Protocol: HTTP 402 "Payment Required"
 * Open standard by Coinbase + Cloudflare (Apache 2.0)
 *
 * Flow:
 *   1. Client requests resource -> server returns 402 with payment instructions
 *   2. Client pays on-chain, gets a transaction hash
 *   3. Client retries with X-Payment header containing base64-encoded proof
 *   4. Server (or facilitator service) verifies proof and delivers resource
 *
 * In production: step 4 calls a facilitator API (e.g. x402.org/facilitate)
 * that verifies the on-chain transaction. Here we mock that verification.
 */

const express = require('express');
const app = express();
app.use(express.json());

// What this endpoint costs (1 USDC = 1_000_000 in 6-decimal units)
const PRICE_USDC_UNITS = 1_000_000;
const RECIPIENT_WALLET = '0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00';
const RESOURCE_URL = 'http://localhost:3001/api/weather';

/**
 * Mock payment verifier.
 * In production: POST to https://x402.org/facilitate with the payment header
 * and get back { isValid: true/false }.
 */
function verifyPaymentProof(paymentHeader) {
  try {
    const payment = JSON.parse(Buffer.from(paymentHeader, 'base64').toString('utf8'));

    return (
      payment.scheme === 'exact' &&
      payment.network === 'base-sepolia' &&
      payment.payload?.to === RECIPIENT_WALLET &&
      parseInt(payment.payload?.amount) >= PRICE_USDC_UNITS &&
      payment.payload?.txHash?.startsWith('0x')
    );
  } catch {
    return false;
  }
}

app.get('/api/weather', (req, res) => {
  const paymentHeader = req.headers['x-payment'];

  // No payment header — return 402 with machine-readable payment requirements
  if (!paymentHeader) {
    console.log('[x402 Server] No payment — returning 402 with requirements');
    return res.status(402).json({
      x402Version: 1,
      error: 'Payment Required',
      accepts: [
        {
          scheme: 'exact',
          network: 'base-sepolia',
          maxAmountRequired: String(PRICE_USDC_UNITS),
          resource: RESOURCE_URL,
          description: 'Real-time weather data (1 USDC per request)',
          mimeType: 'application/json',
          payToAddress: RECIPIENT_WALLET,
          requiredDeadlineSeconds: 300,
          extra: {
            name: 'USD Coin',
            symbol: 'USDC',
            decimals: 6,
          },
        },
      ],
    });
  }

  // Has payment header — verify the proof
  if (!verifyPaymentProof(paymentHeader)) {
    console.log('[x402 Server] Invalid payment proof');
    return res.status(402).json({ error: 'Invalid or insufficient payment proof' });
  }

  // Verified — deliver the resource
  console.log('[x402 Server] Payment verified! Delivering resource.');
  res.json({
    location: 'San Francisco, CA',
    temperature: 68,
    feelsLike: 65,
    condition: 'Partly cloudy',
    humidity: '72%',
    _meta: { paidWith: 'x402', amount: '1 USDC', network: 'base-sepolia' },
  });
});

app.listen(3001, () => {
  console.log('x402 server listening on http://localhost:3001');
  console.log('Protected resource: GET /api/weather (costs 1 USDC)\n');
});
