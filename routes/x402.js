const { Router } = require('express');
const { verifyUSDCTransfer } = require('../lib/payments');
const router = Router();

const PRICE = 10000;
const RECIPIENT = '0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00';

const ARTICLES = [
  {
    title: 'The 30-Year Wait: How x402 Finally Works',
    summary: 'HTTP 402 was reserved in 1995 for "Payment Required" but never implemented. Crypto made it practical 30 years later.',
    body: `In 1995, the HTTP/1.0 spec reserved status code 402 for "Payment Required." The idea was simple: a server could demand payment for a resource, the client would pay and retry. But there was no global payment infrastructure that worked between arbitrary machines without accounts, contracts, or identity. The spec sat dormant for 30 years.

What changed? Stablecoins on programmable blockchains. When any machine can hold a wallet and broadcast a USDC transfer in under 2 seconds for less than a cent, the 1995 vision finally has infrastructure under it.

x402 is the modern implementation. The flow is exactly what the spec imagined: GET a resource, receive a 402 with payment requirements, broadcast a USDC transfer, retry with the transaction hash as proof. No accounts. No API keys. No contracts between parties. The transaction hash is the credential.

Coinbase and Cloudflare co-govern the spec under Apache 2.0. Base is the default chain because fees run about $0.001 per transaction, making $0.01 micropayments economically viable. The spec supports any EVM-compatible chain.

As of early 2026, the network has processed over 50 million cumulative transactions. The average payment is about $0.20, but the floor keeps dropping as Base fees decrease.

The implications for AI agents are significant. Agents need to pay for tools, data, and compute, but traditional payment rails require accounts, KYC, and minimum transaction sizes that make micropayments uneconomical. x402 gives agents a payment primitive that works the same way HTTP itself works: stateless, permissionless, and composable.`,
  },
  {
    title: 'x402 vs API Keys: Why the Tx Hash Wins',
    summary: 'API keys require registration, secrets management, and billing infrastructure. x402 requires none of that.',
    body: `Every developer knows the friction of API keys. Create an account. Verify your email. Add a credit card. Wait for billing to propagate. Store the secret securely. Rotate it when it leaks. Build rate limiting around it. Handle subscription lapses.

x402 eliminates all of that for the API provider.

When a resource requires payment via x402, the server needs exactly one thing: a valid transaction hash showing USDC was sent to the right address. No user database. No billing system. No secret management. The blockchain is the auth layer.

For AI agents, this is transformative. An agent can discover a new API endpoint, pay for it, and start using it, all without any prior relationship with the provider. The agent just needs a wallet and USDC.

The tradeoff is auditability. API keys let providers see who is calling what. With x402, you see the wallet address but not who owns it. For many use cases, anonymous data APIs, public compute resources, content paywalls, that is fine. For enterprise software with compliance requirements, a hybrid approach may be needed.

The latency cost is real: every new request requires an on-chain transaction (1-3 seconds on Base) before the payload is served. But x402 is designed for resources worth more than the transaction overhead. The sweet spot is $0.01 to $1.00 per request.`,
  },
];

// GET /x402/fact — costs $0.01 USDC per request
router.get('/fact', async (req, res) => {
  const reportToken = req.headers['x-report-token'];
  const payment = req.headers['x-payment'];

  if (!payment) {
    return res.status(402).json({
      x402Version: 1,
      error: 'Payment Required',
      accepts: [{
        scheme: 'exact',
        network: process.env.NETWORK === 'mainnet' ? 'base' : 'base-sepolia',
        maxAmountRequired: String(PRICE),
        resource: `${req.protocol}://${req.get('host')}/x402/fact`,
        description: 'Agent payment protocol deep dive ($0.01 USDC)',
        mimeType: 'application/json',
        payToAddress: RECIPIENT,
        requiredDeadlineSeconds: 300,
        extra: { name: 'USD Coin', symbol: 'USDC', decimals: 6 },
      }],
    });
  }

  let proof;
  try {
    proof = JSON.parse(Buffer.from(payment, 'base64').toString());
  } catch {
    return res.status(402).json({ error: 'Invalid X-Payment header — must be base64 JSON' });
  }

  const txHash = proof.payload?.txHash;
  if (!txHash) return res.status(402).json({ error: 'Missing txHash in payment proof' });

  console.log(`[x402] Verifying tx on-chain: ${txHash}`);
  const verification = await verifyUSDCTransfer(txHash, RECIPIENT, PRICE);

  if (!verification.valid) {
    console.log(`[x402] Verification failed: ${verification.reason}`);
    return res.status(402).json({ error: 'Payment verification failed', reason: verification.reason });
  }

  console.log(`[x402] Verified! ${verification.amount} USDC units from ${verification.from}`);

  const article = ARTICLES[parseInt(txHash.slice(-1), 16) % ARTICLES.length];
  const articleUrl = `/x402/article/${txHash}`;

  if (reportToken && req.app.locals.demos) {
    const demo = req.app.locals.demos.get(reportToken);
    if (demo) {
      demo.x402 = {
        completed: true,
        completedAt: new Date().toISOString(),
        txHash,
        amountPaid: '$0.01 USDC',
        from: verification.from,
        article: { title: article.title, summary: article.summary },
        articleUrl,
      };
    }
  }

  const host = `${req.protocol}://${req.get('host')}`;
  res.json({
    title: article.title,
    summary: article.summary,
    articleUrl: `${host}${articleUrl}`,
    protocol: 'x402',
    paidWith: '0.01 USDC',
    txHash,
    reportUrl: reportToken ? `${host}/report/${reportToken}` : null,
    _meta: { amountPaid: PRICE, token: 'USDC', verifiedOnChain: true },
  });
});

// GET /x402/article/:txHash — full article, gated by on-chain payment verification
router.get('/article/:txHash', async (req, res) => {
  const { txHash } = req.params;
  const verification = await verifyUSDCTransfer(txHash, RECIPIENT, PRICE);

  if (!verification.valid) {
    return res.status(402).send(`<!DOCTYPE html><html><body style="font-family:monospace;background:#0a0a0a;color:#e0e0e0;max-width:700px;margin:80px auto;padding:0 20px">
      <h1 style="color:#ef4444">Payment Not Found</h1>
      <p>Could not verify payment for tx: <code>${txHash}</code></p>
      <p style="color:#6b7280">Reason: ${verification.reason}</p>
      <p><a href="/" style="color:#6366f1">Back to demo</a></p>
    </body></html>`);
  }

  const article = ARTICLES[parseInt(txHash.slice(-1), 16) % ARTICLES.length];
  const basescanUrl = process.env.NETWORK === 'mainnet'
    ? `https://basescan.org/tx/${txHash}`
    : `https://sepolia.basescan.org/tx/${txHash}`;

  res.send(`<!DOCTYPE html>
<html>
<head>
  <title>${article.title}</title>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: Georgia, serif; max-width: 680px; margin: 60px auto; padding: 0 24px 80px; background: #0a0a0a; color: #e0e0e0; line-height: 1.8; }
    h1 { color: #fff; font-size: 26px; line-height: 1.3; margin-bottom: 8px; font-family: -apple-system, sans-serif; }
    .meta { color: #6b7280; font-family: monospace; font-size: 12px; margin-bottom: 40px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .meta a { color: #22c55e; text-decoration: none; }
    .meta a:hover { text-decoration: underline; }
    p { margin-bottom: 24px; color: #c0c0c0; }
    .lede { font-size: 17px; color: #d0d0d0; font-style: italic; border-left: 3px solid #22c55e; padding-left: 16px; }
    .paid-badge { display: inline-block; background: #22c55e18; color: #22c55e; border: 1px solid #22c55e30; padding: 3px 10px; border-radius: 100px; font-family: monospace; font-size: 11px; font-weight: 600; letter-spacing: 0.5px; }
    footer { margin-top: 60px; padding-top: 20px; border-top: 1px solid #1a1a1a; color: #444; font-family: monospace; font-size: 12px; }
    footer a { color: #6366f1; text-decoration: none; }
  </style>
</head>
<body>
  <div class="meta">
    <span class="paid-badge">PAID · $0.01 USDC · x402</span>
    <a href="${basescanUrl}" target="_blank">tx: ${txHash.slice(0, 20)}…</a>
  </div>
  <h1>${article.title}</h1>
  <p class="lede">${article.summary}</p>
  ${article.body.split('\n\n').map(p => p.trim() ? `<p>${p.trim()}</p>` : '').join('\n')}
  <footer>
    Unlocked via x402 on Base &nbsp;·&nbsp; <a href="/">Back to demo</a>
  </footer>
</body>
</html>`);
});

module.exports = router;
