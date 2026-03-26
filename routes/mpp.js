const { Router } = require('express');
const crypto = require('crypto');
const { verifyUSDCTransfer } = require('../lib/payments');
const router = Router();

const PRICE_PER_CALL = 0.01;
const PRICE_UNITS_PER_CALL = 10000;
const RECIPIENT = '0xBB0E611BB8f265DbbFbF5E16C151E90428d22F00';

// POST /mpp/sessions
router.post('/sessions', async (req, res) => {
  const { agentId, spendingLimit = 0.03, paymentMethod, reportToken, fundingTxHash } = req.body;

  if (!fundingTxHash) {
    return res.status(402).json({
      error: 'Session funding required',
      protocol: 'MPP',
      instructions: 'Send USDC to fund the session, then include fundingTxHash in this request',
      recipient: RECIPIENT,
      requiredAmount: `${Math.round(spendingLimit * 1_000_000)} USDC units ($${spendingLimit})`,
      hint: 'Use lib/payments.js sendUSDC() to fund, then retry with fundingTxHash',
    });
  }

  const requiredUnits = Math.round(parseFloat(spendingLimit) * 1_000_000);
  console.log(`[MPP] Verifying session funding tx: ${fundingTxHash}`);
  const verification = await verifyUSDCTransfer(fundingTxHash, RECIPIENT, requiredUnits);

  if (!verification.valid) {
    console.log(`[MPP] Funding verification failed: ${verification.reason}`);
    return res.status(402).json({ error: 'Session funding verification failed', reason: verification.reason });
  }

  console.log(`[MPP] Session funded! ${verification.amount} USDC units from ${verification.from}`);

  const sessionToken = `mpp_${crypto.randomBytes(8).toString('hex')}`;
  const session = {
    sessionToken,
    agentId: agentId || 'agent',
    spendingLimit: parseFloat(spendingLimit),
    currency: 'USD',
    paymentMethod: paymentMethod || { provider: 'Base', type: 'stablecoin', token: 'USDC', network: process.env.NETWORK === 'mainnet' ? 'base' : 'base-sepolia' },
    fundingTxHash,
    fundedBy: verification.from,
    spent: 0,
    transactions: [],
    taskResults: [],
    createdAt: new Date().toISOString(),
    reportToken,
  };
  req.app.locals.sessions.set(sessionToken, session);

  const host = `${req.protocol}://${req.get('host')}`;
  res.status(201).json({
    sessionToken,
    spendingLimit: session.spendingLimit,
    currency: 'USD',
    paymentMethod: session.paymentMethod,
    fundingTxHash,
    remaining: session.spendingLimit,
    sessionUrl: `${host}/mpp/session/${sessionToken}`,
    hint: `Include header: mpp-session-token: ${sessionToken}`,
  });
});

// GET /mpp/session/:token — human-readable session results page
router.get('/session/:token', (req, res) => {
  const s = req.app.locals.sessions.get(req.params.token);
  if (!s) return res.status(404).send(`<html><body style="font-family:monospace;background:#0a0a0a;color:#e0e0e0;max-width:700px;margin:80px auto;padding:0 20px"><h1 style="color:#ef4444">Session Not Found</h1><p>Token: <code>${req.params.token}</code></p><p><a href="/" style="color:#6366f1">Back to demo</a></p></body></html>`);

  const IS_MAINNET = process.env.NETWORK === 'mainnet';
  const basescanBase = IS_MAINNET ? 'https://basescan.org/tx' : 'https://sepolia.basescan.org/tx';

  const taskHtml = s.taskResults.map((t, i) => {
    const resultDisplay = Array.isArray(t.result)
      ? `<div style="color:#eab308;font-family:monospace;font-size:12px">[${t.result.join(', ')}]</div>`
      : `<p style="color:#c0c0c0;font-size:13px;line-height:1.7">${String(t.result)}</p>`;
    return `
    <div style="margin-bottom:28px;padding-bottom:28px;border-bottom:1px solid #1a1a1a">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
        <span style="background:#eab30820;color:#eab308;border:1px solid #eab30830;padding:2px 8px;border-radius:100px;font-size:10px;font-weight:600;letter-spacing:1px">${t.type.toUpperCase()}</span>
        <span style="color:#555;font-size:11px">${t.cost} · call ${i + 1}</span>
      </div>
      ${t.description ? `<div style="color:#888;font-size:11px;font-style:italic;margin-bottom:8px">${t.description}</div>` : ''}
      <div style="color:#555;font-size:11px;margin-bottom:8px">Input text: <span style="color:#999">"${t.input}"</span></div>
      ${resultDisplay}
    </div>`;
  }).join('');

  res.send(`<!DOCTYPE html>
<html>
<head>
  <title>MPP Session Results</title>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: 'SF Mono', 'Fira Code', monospace; max-width: 700px; margin: 60px auto; padding: 0 24px 80px; background: #0a0a0a; color: #e0e0e0; line-height: 1.8; }
    h1 { color: #fff; font-size: 22px; margin-bottom: 8px; }
    .meta { color: #555; font-size: 12px; margin-bottom: 40px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .meta a { color: #eab308; text-decoration: none; }
    .badge { display: inline-block; background: #eab30820; color: #eab308; border: 1px solid #eab30830; padding: 3px 10px; border-radius: 100px; font-size: 11px; font-weight: 600; }
    footer { margin-top: 60px; padding-top: 20px; border-top: 1px solid #1a1a1a; color: #444; font-size: 12px; }
    footer a { color: #6366f1; text-decoration: none; }
  </style>
</head>
<body>
  <div class="meta">
    <span class="badge">MPP SESSION · ${s.taskResults.length} CALLS · ${s.totalSpent || '$' + s.spent.toFixed(2) + ' USDC'}</span>
    <a href="${basescanBase}/${s.fundingTxHash}" target="_blank">funding tx: ${s.fundingTxHash?.slice(0, 18)}… ↗</a>
  </div>
  <h1>Session Task Results</h1>
  <p style="color:#555;font-size:12px;margin-bottom:32px">Pre-funded with $${s.spendingLimit} USDC · ${s.taskResults.length} calls debited at $0.01 each · no on-chain tx per call</p>

  ${s.taskResults.length ? taskHtml : '<p style="color:#555">No tasks completed yet.</p>'}

  <footer>
    Unlocked via MPP on Base &nbsp;·&nbsp; <a href="/">Back to demo</a>
  </footer>
</body>
</html>`);
});

// GET /mpp/sessions/:token (JSON)
router.get('/sessions/:token', (req, res) => {
  const s = req.app.locals.sessions.get(req.params.token);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  res.json({ ...s, remaining: parseFloat((s.spendingLimit - s.spent).toFixed(4)) });
});

// POST /mpp/task — $0.01 per call, debited from pre-funded session
router.post('/task', (req, res) => {
  const sessionToken = req.headers['mpp-session-token'];
  const { type = 'summarize', input = '' } = req.body;

  if (!sessionToken) {
    return res.status(402).json({
      error: 'Payment Required',
      protocol: 'MPP',
      setup: 'POST /mpp/sessions with a fundingTxHash to create a pre-funded session',
      pricePerCall: `$${PRICE_PER_CALL}`,
    });
  }

  const session = req.app.locals.sessions.get(sessionToken);
  if (!session) return res.status(401).json({ error: 'Invalid session token' });

  const newTotal = parseFloat((session.spent + PRICE_PER_CALL).toFixed(4));
  if (newTotal > session.spendingLimit) {
    return res.status(402).json({
      error: 'Session spending limit exceeded',
      spent: session.spent,
      limit: session.spendingLimit,
    });
  }

  session.spent = newTotal;
  session.transactions.push({ type, amount: PRICE_PER_CALL, at: new Date().toISOString() });

  // Simulated AI service responses. In production, these would be real API calls
  // (e.g. Claude for summarize/analyze, text-embedding-3 for embed).
  const snippet = input.slice(0, 60);
  const taskDescriptions = {
    summarize: 'Extracts key themes and concepts from the input text. Simulates a content summarization API.',
    analyze: 'Scores sentiment and identifies the core claim and signal strength. Simulates a market intelligence or research API.',
    translate: 'Translates the input text to Spanish. Simulates a translation API.',
    embed: 'Converts the input text to an 8-dimensional vector embedding. Simulates a semantic search embeddings API (real embeddings are typically 1,536 dimensions).',
  };
  const results = {
    summarize: `Input: "${input}" — Key themes: agent-native payments, machine-to-machine commerce, programmable money. The shift from API keys to wallet addresses as auth primitives is the core architectural change.`,
    analyze: `Input: "${input}" — Sentiment: constructive (0.87). Core claim: payments as protocol primitive, not product layer. Signal strength: high — aligns with broader shift toward autonomous agent infrastructure. Recommended action: monitor x402 and MPP adoption curves.`,
    translate: `[ES] Input: "${input}" → ${input ? input.replace('agent', 'agente').replace('payment', 'pago').replace('for', 'para') : 'La economía de agentes está redefiniendo cómo el software paga por el software.'}`,
    embed: Array.from({ length: 8 }, (_, i) => parseFloat((Math.sin(i * 1.3 + input.length * 0.01) * 0.5 + 0.5).toFixed(4))),
  };

  const result = results[type] || results.summarize;
  const description = taskDescriptions[type] || taskDescriptions.summarize;

  // Store task results for the report (full result, not truncated)
  session.taskResults.push({ type, input, result, description, cost: `$${PRICE_PER_CALL}` });

  const reportToken = session.reportToken || req.headers['x-report-token'];
  if (reportToken && req.app.locals.demos) {
    const demo = req.app.locals.demos.get(reportToken);
    if (demo) {
      demo.mpp = {
        completed: true,
        completedAt: demo.mpp?.completedAt || new Date().toISOString(),
        sessionToken,
        fundingTxHash: session.fundingTxHash,
        callsCompleted: session.transactions.length,
        totalSpent: `$${session.spent.toFixed(2)} USDC`,
        taskResults: session.taskResults,
      };
    }
  }

  const reportTokenForReport = session.reportToken || req.headers['x-report-token'];
  const host = `${req.protocol}://${req.get('host')}`;
  res.json({
    result,
    type,
    description,
    cost: `$${PRICE_PER_CALL}`,
    sessionSpent: `$${session.spent.toFixed(2)}`,
    sessionRemaining: `$${(session.spendingLimit - session.spent).toFixed(2)}`,
    note: 'Debited from pre-funded session — no on-chain tx per call',
    reportUrl: reportTokenForReport ? `${host}/report/${reportTokenForReport}` : null,
  });
});

module.exports = router;
