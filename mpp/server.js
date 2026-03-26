/**
 * MPP Server — Session-Based Micropayments
 *
 * Protocol: Machine Payments Protocol (Stripe + Tempo, launched March 2026)
 *
 * Key idea: agents pre-authorize a spending budget once, then stream many
 * micropayments without re-authorization for each call. The session acts
 * as a pre-approved payment envelope.
 *
 * Flow:
 *   1. Agent creates a session with a spending limit  -> POST /sessions
 *   2. Server returns a session token
 *   3. Agent includes token in every request
 *   4. Server debits the session per call; rejects if over limit
 *   5. Agent can inspect session balance at any time  -> GET /sessions/:token
 */

const express = require('express');
const crypto = require('crypto');
const app = express();
app.use(express.json());

// In-memory session store (production: Redis or DB)
const sessions = new Map();

// Per-endpoint prices in USD
const PRICES = {
  '/api/summarize': 0.05,
  '/api/translate': 0.10,
  '/api/analyze':   0.25,
  '/api/embed':     0.02,
};

// --- Session Management ---

app.post('/sessions', (req, res) => {
  const { agentId, spendingLimit, currency = 'USD', description, paymentMethod } = req.body;

  if (!agentId || !spendingLimit) {
    return res.status(400).json({ error: 'agentId and spendingLimit are required' });
  }

  const sessionToken = `mpp_sess_${crypto.randomBytes(12).toString('hex')}`;
  const session = {
    sessionToken,
    agentId,
    spendingLimit: parseFloat(spendingLimit),
    currency,
    description: description || 'Agent session',
    paymentMethod: paymentMethod || { provider: 'unknown', type: 'unknown' },
    spent: 0,
    transactions: [],
    createdAt: new Date().toISOString(),
    status: 'active',
  };

  sessions.set(sessionToken, session);
  const pm = session.paymentMethod;
  console.log(`[MPP Server] Session created: ${sessionToken}`);
  console.log(`             Agent: ${agentId} | Limit: $${spendingLimit} ${currency}`);
  console.log(`             Rail:  ${pm.provider} (${pm.token || pm.type}${pm.network ? ' on ' + pm.network : ''})\n`);

  res.status(201).json({
    sessionToken,
    spendingLimit: session.spendingLimit,
    currency,
    paymentMethod: session.paymentMethod,
    remaining: session.spendingLimit,
  });
});

app.get('/sessions/:token', (req, res) => {
  const session = sessions.get(req.params.token);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({
    ...session,
    remaining: parseFloat((session.spendingLimit - session.spent).toFixed(4)),
  });
});

// --- Payment Middleware ---

function requireMPPSession(req, res, next) {
  const price = PRICES[req.path];
  if (!price) return next(); // endpoint not priced

  const sessionToken = req.headers['mpp-session-token'];

  // No session token — return 402 with setup instructions
  if (!sessionToken) {
    return res.status(402).json({
      error: 'Payment Required',
      protocol: 'MPP',
      endpoint: req.path,
      price,
      currency: 'USD',
      setup: {
        step1: 'POST /sessions with { agentId, spendingLimit }',
        step2: `Include header: mpp-session-token: <token>`,
      },
    });
  }

  const session = sessions.get(sessionToken);
  if (!session) return res.status(401).json({ error: 'Invalid session token' });
  if (session.status !== 'active') return res.status(402).json({ error: 'Session is not active' });

  const newTotal = parseFloat((session.spent + price).toFixed(4));
  if (newTotal > session.spendingLimit) {
    return res.status(402).json({
      error: 'Session spending limit exceeded',
      spent: session.spent,
      limit: session.spendingLimit,
      requested: price,
    });
  }

  // Debit session
  session.spent = newTotal;
  session.transactions.push({
    endpoint: req.path,
    amount: price,
    at: new Date().toISOString(),
  });

  const remaining = parseFloat((session.spendingLimit - session.spent).toFixed(4));
  console.log(`[MPP Server] Charged $${price} for ${req.path} | Spent: $${session.spent} / $${session.spendingLimit} | Remaining: $${remaining}`);

  res.locals.session = session;
  next();
}

// --- Priced Endpoints ---

app.post('/api/summarize', requireMPPSession, (req, res) => {
  const { text = '' } = req.body;
  res.json({
    result: `Summary: "${text.slice(0, 60).trim()}${text.length > 60 ? '...' : ''}"`,
    cost: PRICES['/api/summarize'],
    currency: 'USD',
  });
});

app.post('/api/translate', requireMPPSession, (req, res) => {
  const { text = '', targetLang = 'Spanish' } = req.body;
  res.json({
    result: `[${targetLang}] ${text}`,
    cost: PRICES['/api/translate'],
    currency: 'USD',
  });
});

app.post('/api/analyze', requireMPPSession, (req, res) => {
  res.json({
    result: { sentiment: 'positive', score: 0.87, entities: ['product', 'quality'] },
    cost: PRICES['/api/analyze'],
    currency: 'USD',
  });
});

app.post('/api/embed', requireMPPSession, (req, res) => {
  res.json({
    result: Array.from({ length: 8 }, () => parseFloat(Math.random().toFixed(4))),
    dimensions: 8,
    cost: PRICES['/api/embed'],
    currency: 'USD',
    note: 'Mocked embedding vector (production: 1536-dim)',
  });
});

app.listen(3002, () => {
  console.log('MPP server listening on http://localhost:3002');
  console.log('Endpoints: /api/summarize ($0.05), /api/translate ($0.10), /api/analyze ($0.25), /api/embed ($0.02)');
  console.log('Create a session at POST /sessions\n');
});
