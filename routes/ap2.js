const { Router } = require('express');
const { MandateIssuer, verifyMandate } = require('../lib/issuer');
const { verifyUSDCTransfer } = require('../lib/payments');
const router = Router();

const CATALOG = [
  { id: 'fact-001', name: 'AP2 Protocol Deep Dive',   price: 0.01, currency: 'USD' },
  { id: 'fact-002', name: 'Agent Payment Comparison', price: 0.01, currency: 'USD' },
];
const RECIPIENT = '0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00';

const CONTENT = {
  'fact-001': {
    title: 'AP2 Protocol Deep Dive',
    body: `AP2 (Agent Payment Protocol) is a W3C Verifiable Credential-based payment system designed for agentic commerce. Where x402 proves "someone paid some amount" and MPP proves "a session was funded," AP2 proves "this specific agent, acting on behalf of this specific user, authorized exactly these items at exactly these prices."

The core primitive is the Cart Mandate: a signed VC that binds the user's identity (via their Ed25519 keypair) to the exact items, quantities, and prices in the cart. The merchant receives cryptographic proof of user intent that cannot be forged, replayed, or altered by the agent acting on the user's behalf.

This matters because agents introduce a new attack surface. Without mandate-based authorization, a compromised agent could silently redirect purchases, inflate quantities, or substitute items. The Cart Mandate makes that impossible — any modification invalidates the signature.

AP2 is governed by a coalition of 60+ organizations including Google, Visa, and major financial institutions. The VC format is interoperable with the broader W3C DID ecosystem, meaning mandates can be issued by wallets, verified by merchants, and audited by regulators using standard tooling.

The tradeoff is overhead. AP2 requires VC issuance, Ed25519 signing, and signature verification on every transaction. For a $0.01 API call, that overhead is disproportionate. AP2 is designed for higher-stakes purchases where auditability and non-repudiation justify the complexity.`,
  },
  'fact-002': {
    title: 'Agent Payment Protocols: x402 vs MPP vs AP2',
    body: `Three protocols are competing to become the standard payment primitive for AI agents. They solve the same problem — how does an agent pay for things? — but make very different tradeoffs.

x402 is the simplest. No state, no accounts, no prior relationship required. The agent broadcasts a USDC transfer, includes the tx hash as proof, gets the resource. The entire auth layer is the blockchain. Best for anonymous micropayments, permissionless APIs, and scenarios where the merchant doesn't need to know who's buying.

MPP is optimized for batch workflows. The agent pre-authorizes a spending budget with a single on-chain transaction, then streams dozens or hundreds of calls within that budget using only a session token. The per-call overhead drops to near zero. Best for agents that need to make many calls to the same provider — LLM inference, embeddings, data enrichment pipelines.

AP2 is the most expressive. The user's wallet signs a Verifiable Credential over the exact cart contents. The merchant gets cryptographic proof not just that money moved, but that the user specifically authorized this purchase. Best for high-value transactions, regulated industries, and scenarios where an audit trail matters.

The protocols are complementary, not competing. A well-designed agentic system might use x402 for discovery (trying new APIs cheaply), MPP for production workflows (batch processing with budget control), and AP2 for user-facing purchases that need accountability. The right protocol depends on the risk profile, not the amount.`,
  },
};

router.get('/catalog', (req, res) => {
  res.json({
    merchant: 'demo.payments-prototype.dev',
    protocol: 'AP2',
    items: CATALOG,
    hint: 'POST /ap2/checkout/initiate with { itemIds: ["fact-001","fact-002"] }',
  });
});

router.post('/checkout/initiate', (req, res) => {
  const { itemIds = ['fact-001', 'fact-002'] } = req.body;
  const items = itemIds.map(id => CATALOG.find(i => i.id === id)).filter(Boolean);
  const totalAmount = items.reduce((s, i) => s + i.price, 0);

  res.json({
    checkoutId: `chk_${Date.now()}`,
    cart: { items, totalAmount, currency: 'USD', merchant: 'demo.payments-prototype.dev' },
    protocol: 'AP2',
    paymentInstructions: {
      recipient: RECIPIENT,
      amountUnits: Math.round(totalAmount * 1_000_000),
      amountUSD: totalAmount,
      note: 'Send USDC, get txHash, include in paymentMandate.credentialSubject.mandate.paymentMethod.txHash',
    },
  });
});

router.post('/checkout/complete', async (req, res) => {
  const { cartMandate, paymentMandate, reportToken } = req.body;
  if (!cartMandate) return res.status(400).json({ error: 'cartMandate VC required' });

  const cartVerification = verifyMandate(cartMandate);
  if (!cartVerification.valid) {
    return res.status(400).json({ error: 'Cart Mandate invalid', reason: cartVerification.reason });
  }

  if (paymentMandate) {
    const payVerification = verifyMandate(paymentMandate);
    if (!payVerification.valid) {
      return res.status(400).json({ error: 'Payment Mandate invalid', reason: payVerification.reason });
    }

    const pm = paymentMandate.credentialSubject?.mandate?.paymentMethod;
    if (pm?.txHash) {
      const { mandate } = cartMandate.credentialSubject;
      const requiredUnits = Math.round(mandate.totalAmount * 1_000_000);

      console.log(`[AP2] Verifying payment tx on-chain: ${pm.txHash}`);
      const onChain = await verifyUSDCTransfer(pm.txHash, RECIPIENT, requiredUnits);

      if (!onChain.valid) {
        console.log(`[AP2] Payment verification failed: ${onChain.reason}`);
        return res.status(402).json({ error: 'On-chain payment verification failed', reason: onChain.reason });
      }
      console.log(`[AP2] Payment verified on-chain! ${onChain.amount} USDC units from ${onChain.from}`);
    }
  }

  const { credentialSubject: { mandate } } = cartMandate;
  const orderId = `ord_${Date.now()}`;
  const purchasedItems = mandate.items.map(item => ({
    id: item.id,
    name: item.name,
    ...CONTENT[item.id],
  }));

  const txHash = paymentMandate?.credentialSubject?.mandate?.paymentMethod?.txHash;
  const host = `${req.protocol}://${req.get('host')}`;
  const orderUrl = `${host}/ap2/order/${orderId}`;

  // Store full order for the order page
  if (req.app.locals.orders) {
    req.app.locals.orders.set(orderId, {
      orderId,
      totalCharged: `$${mandate.totalAmount.toFixed(2)} USDC`,
      mandateIssuer: cartMandate.issuer,
      txHash,
      purchasedItems,
      fulfilledAt: new Date().toISOString(),
    });
  }

  const token = reportToken || req.headers['x-report-token'];
  if (token && req.app.locals.demos) {
    const demo = req.app.locals.demos.get(token);
    if (demo) {
      demo.ap2 = {
        completed: true,
        completedAt: new Date().toISOString(),
        orderId,
        orderUrl,
        totalCharged: `$${mandate.totalAmount.toFixed(2)} USDC`,
        mandateIssuer: cartMandate.issuer,
        mandateVerified: true,
        txHash,
        purchasedItems: purchasedItems.map(i => ({ id: i.id, title: i.title, body: i.body })),
      };
    }
  }

  res.json({
    status: 'fulfilled',
    orderId,
    orderUrl,
    items: mandate.items,
    totalCharged: mandate.totalAmount,
    currency: mandate.currency,
    verifiedMandates: { cart: true, payment: !!paymentMandate },
    content: Object.fromEntries(purchasedItems.map(i => [i.id, { title: i.title, body: i.body }])),
    reportUrl: token ? `${host}/report/${token}` : null,
  });
});

// GET /ap2/order/:orderId — human-readable purchased content page
router.get('/order/:orderId', (req, res) => {
  const order = req.app.locals.orders?.get(req.params.orderId);
  if (!order) return res.status(404).send(`<html><body style="font-family:monospace;background:#0a0a0a;color:#e0e0e0;max-width:700px;margin:80px auto;padding:0 20px"><h1 style="color:#ef4444">Order Not Found</h1><p>Order ID: <code>${req.params.orderId}</code></p><p><a href="/" style="color:#6366f1">Back to demo</a></p></body></html>`);

  const IS_MAINNET = process.env.NETWORK === 'mainnet';
  const basescanBase = IS_MAINNET ? 'https://basescan.org/tx' : 'https://sepolia.basescan.org/tx';

  const itemsHtml = order.purchasedItems.map(item => `
    <div style="margin-bottom:48px">
      <h2 style="color:#fff;font-size:18px;margin-bottom:12px;font-family:-apple-system,sans-serif">${item.title}</h2>
      ${item.body.split('\n\n').map(p => p.trim() ? `<p style="color:#c0c0c0;font-size:13px;line-height:1.8;margin-bottom:20px">${p.trim()}</p>` : '').join('')}
    </div>`).join('<hr style="border:none;border-top:1px solid #1a1a1a;margin:40px 0">');

  res.send(`<!DOCTYPE html>
<html>
<head>
  <title>AP2 Order — ${order.orderId}</title>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: Georgia, serif; max-width: 700px; margin: 60px auto; padding: 0 24px 80px; background: #0a0a0a; color: #e0e0e0; line-height: 1.8; }
    .meta { color: #555; font-family: monospace; font-size: 12px; margin-bottom: 40px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .meta a { color: #6366f1; text-decoration: none; }
    .badge { display: inline-block; background: #6366f118; color: #6366f1; border: 1px solid #6366f130; padding: 3px 10px; border-radius: 100px; font-size: 11px; font-weight: 600; letter-spacing: 0.5px; font-family: monospace; }
    footer { margin-top: 60px; padding-top: 20px; border-top: 1px solid #1a1a1a; color: #444; font-family: monospace; font-size: 12px; }
    footer a { color: #6366f1; text-decoration: none; }
  </style>
</head>
<body>
  <div class="meta">
    <span class="badge">PAID · ${order.totalCharged} · AP2</span>
    ${order.txHash ? `<a href="${basescanBase}/${order.txHash}" target="_blank">tx: ${order.txHash.slice(0, 18)}… ↗</a>` : ''}
    <span style="color:#333">Mandates verified ✓</span>
  </div>

  ${itemsHtml}

  <footer>
    Unlocked via AP2 mandate on Base &nbsp;·&nbsp; Order: <code>${order.orderId}</code> &nbsp;·&nbsp; <a href="/">Back to demo</a>
  </footer>
</body>
</html>`);
});

module.exports = router;
