/**
 * AP2 Server — Merchant
 *
 * Protocol: Agent Payments Protocol (Google + 60 orgs incl. Mastercard, PayPal, Coinbase)
 *
 * Key idea: Verifiable Credential "Mandates" give merchants cryptographic, non-repudiable
 * proof that a specific user authorized a specific purchase. The agent can't forge or
 * modify the cart — the user's signature covers the exact items and price.
 *
 * Flow:
 *   1. Agent fetches catalog
 *   2. Agent calls POST /checkout/initiate to get the cart summary
 *   3. User's wallet signs a Cart Mandate VC over the exact cart
 *   4. Agent submits the signed mandate to POST /checkout/complete
 *   5. Merchant verifies the VC signature and fulfills the order
 */

const express = require('express');
const { verifyMandate } = require('./issuer');
const app = express();
app.use(express.json());

// --- Catalog ---

const CATALOG = [
  { id: 'rpt-001', name: 'Market Analysis: Fintech Q1 2026', price: 0.25, currency: 'USD', description: 'Deep-dive into fintech funding trends' },
  { id: 'rpt-002', name: 'Competitor Intel: AI Payments',     price: 0.35, currency: 'USD', description: 'Landscape report on x402, MPP, AP2, ACP' },
  { id: 'rpt-003', name: 'LP Target List: Climate Tech',      price: 0.50, currency: 'USD', description: '150 verified LP contacts with thesis fit' },
];

app.get('/catalog', (req, res) => {
  console.log('[AP2 Server] Catalog requested');
  res.json({ merchant: 'data-reports.example.com', items: CATALOG });
});

// --- Checkout ---

app.post('/checkout/initiate', (req, res) => {
  const { itemIds } = req.body;
  if (!itemIds?.length) return res.status(400).json({ error: 'itemIds required' });

  const items = itemIds.map((id) => CATALOG.find((i) => i.id === id)).filter(Boolean);
  if (!items.length) return res.status(404).json({ error: 'No matching items found' });

  const totalAmount = items.reduce((sum, i) => sum + i.price, 0);

  const cartSummary = {
    items: items.map(({ id, name, price, currency }) => ({ id, name, price, currency })),
    totalAmount,
    currency: 'USD',
    merchant: 'data-reports.example.com',
  };

  console.log(`[AP2 Server] Checkout initiated — ${items.length} items, $${totalAmount}`);
  res.json({
    checkoutId: `chk_${Date.now()}`,
    cart: cartSummary,
    protocol: 'AP2',
    nextStep: 'Have the user sign a CartMandate VC over this cart, then POST to /checkout/complete',
  });
});

app.post('/checkout/complete', (req, res) => {
  const { cartMandate, paymentMandate } = req.body;

  if (!cartMandate) return res.status(400).json({ error: 'cartMandate VC is required' });

  // --- Verify Cart Mandate ---
  console.log('\n[AP2 Server] Verifying Cart Mandate...');
  const cartVerification = verifyMandate(cartMandate);
  console.log(`             Issuer:  ${cartMandate.issuer}`);
  console.log(`             Result:  ${cartVerification.reason}`);

  if (!cartVerification.valid) {
    return res.status(400).json({
      error: 'Cart Mandate verification failed',
      reason: cartVerification.reason,
    });
  }

  // --- Verify Payment Mandate (if provided) ---
  if (paymentMandate) {
    console.log('[AP2 Server] Verifying Payment Mandate...');
    const payVerification = verifyMandate(paymentMandate);
    console.log(`             Result:  ${payVerification.reason}`);
    if (!payVerification.valid) {
      return res.status(400).json({ error: 'Payment Mandate verification failed', reason: payVerification.reason });
    }
  }

  // --- Fulfill Order ---
  const { credentialSubject: { mandate } } = cartMandate;
  const orderId = `ord_${Date.now()}`;

  console.log(`\n[AP2 Server] Order fulfilled: ${orderId}`);
  console.log(`             Items: ${mandate.items.map((i) => i.name).join(', ')}`);
  console.log(`             Total: $${mandate.totalAmount} ${mandate.currency}`);

  res.json({
    status: 'fulfilled',
    orderId,
    items: mandate.items,
    totalCharged: mandate.totalAmount,
    currency: mandate.currency,
    verifiedMandates: {
      cart: true,
      payment: !!paymentMandate,
    },
    downloadLinks: mandate.items.map((item) => ({
      itemId: item.id,
      url: `https://data-reports.example.com/download/${orderId}/${item.id}`,
    })),
    _meta: { protocol: 'AP2', mandateIssuer: cartMandate.issuer },
  });
});

app.listen(3003, () => {
  console.log('AP2 merchant server listening on http://localhost:3003');
  console.log('Endpoints: GET /catalog | POST /checkout/initiate | POST /checkout/complete\n');
});
