const { Router } = require('express');
const router = Router();

router.get('/:token', (req, res) => {
  const demo = req.app.locals.demos.get(req.params.token);
  if (!demo) return res.status(404).json({ error: 'Demo session not found. Start at POST /api/start' });

  const protocols = { x402: demo.x402 || null, mpp: demo.mpp || null, ap2: demo.ap2 || null };
  const completed = Object.values(protocols).filter(Boolean).length;
  const allDone = completed === 3;
  const IS_MAINNET = process.env.NETWORK === 'mainnet';
  const basescanBase = IS_MAINNET ? 'https://basescan.org/tx' : 'https://sepolia.basescan.org/tx';

  const report = {
    reportToken: req.params.token,
    startedAt: demo.startedAt,
    progress: `${completed}/3 protocols completed`,
    protocols,
    comparison: allDone ? {
      summary: 'You tested all three AI agent payment protocols with real on-chain USDC.',
      x402:  { model: 'Pay-per-request', auth: 'X-Payment header (tx hash)', rail: 'On-chain USDC', bestFor: 'Anonymous micropayments, permissionless APIs', overhead: 'Low (2 HTTP round trips + 1 on-chain tx)' },
      mpp:   { model: 'Pre-authorized session', auth: 'mpp-session-token header', rail: 'USDC on Base', bestFor: 'Agent batch workflows, budget-capped tasks', overhead: 'Very low (1 funding tx, N virtual debits)' },
      ap2:   { model: 'Verifiable Credential mandates', auth: 'Ed25519-signed Cart Mandate', rail: 'USDC on Base', bestFor: 'Auditable purchases, compliance, non-repudiation', overhead: 'Higher (VC issuance + signature verification)' },
      keyInsight: 'x402 is stateless and permissionless. MPP is stateful but low-overhead at scale. AP2 is the most expressive — the mandate proves exactly what was authorized, not just that money moved.',
      recommendation: 'Use x402 for simple API gating. Use MPP when your agent needs a budget across many calls. Use AP2 when you need an audit trail of exactly what the user authorized.',
    } : null,
    nextStep: allDone ? 'All done!' : `Remaining: ${['x402','mpp','ap2'].filter(p => !protocols[p]).join(', ')}. See /agent-guide for instructions.`,
  };

  const wantsHtml = req.headers.accept?.includes('text/html') && !req.query.json;
  if (!wantsHtml) return res.json(report);

  const txLink = (hash) => hash
    ? `<a href="${basescanBase}/${hash}" target="_blank" style="color:#22c55e;text-decoration:none;font-family:monospace;font-size:11px">${hash.slice(0,18)}… ↗</a>`
    : '';

  const protocolCards = [
    {
      id: 'x402',
      label: 'x402',
      color: '#22c55e',
      description: 'This x402 request purchases an article.',
      data: protocols.x402,
      render: (d) => `
        <div class="detail-row"><span class="detail-label">Tx</span>${txLink(d.txHash)}</div>
        <div class="detail-row"><span class="detail-label">Paid</span><span>${d.amountPaid}</span></div>
        <div class="detail-row"><span class="detail-label">From</span><span style="font-family:monospace;font-size:11px">${d.from?.slice(0,20)}…</span></div>
        ${d.article ? `
        <div class="content-block">
          <div class="content-title">${d.article.title}</div>
          <div class="content-body">${d.article.summary}</div>
          ${d.articleUrl ? `<a href="${d.articleUrl}" class="read-link">Read full article →</a>` : ''}
        </div>` : ''}`,
    },
    {
      id: 'mpp',
      label: 'MPP',
      color: '#eab308',
      description: 'This MPP request funds two AI inference calls: summarize an article as text input, then analyze it for sentiment and recommended actions.',
      data: protocols.mpp,
      render: (d) => `
        <div class="detail-row"><span class="detail-label">Funding tx</span>${txLink(d.fundingTxHash)}</div>
        <div class="detail-row"><span class="detail-label">Calls</span><span>${d.callsCompleted} tasks @ $0.01 each</span></div>
        <div class="detail-row"><span class="detail-label">Spent</span><span>${d.totalSpent}</span></div>
        ${d.sessionToken ? `<div class="detail-row"><span class="detail-label">Results</span><a href="/mpp/session/${d.sessionToken}" style="color:#eab308;text-decoration:none;font-size:12px">View full session →</a></div>` : ''}
        ${d.taskResults?.length ? `
        <div class="content-block">
          <div class="content-title">Task Results (${d.taskResults.length} calls · no on-chain tx per call)</div>
          ${d.taskResults.map(t => `
            <div style="margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid #1a1a1a">
              <div style="color:#eab308;font-size:11px;margin-bottom:4px">${t.type.toUpperCase()} · ${t.cost}</div>
              <div style="color:#555;font-size:11px;margin-bottom:6px">Input: "${t.input?.slice(0,80)}${t.input?.length > 80 ? '…' : ''}"</div>
              <div style="color:#c0c0c0;font-size:12px;line-height:1.6">${Array.isArray(t.result) ? '[' + t.result.join(', ') + ']' : String(t.result)}</div>
            </div>`).join('')}
        </div>` : ''}`,
    },
    {
      id: 'ap2',
      label: 'AP2',
      color: '#6366f1',
      description: 'This AP2 payment purchases two articles.',
      data: protocols.ap2,
      render: (d) => `
        <div class="detail-row"><span class="detail-label">Tx</span>${txLink(d.txHash)}</div>
        <div class="detail-row"><span class="detail-label">Order</span><span style="font-family:monospace">${d.orderId}</span></div>
        <div class="detail-row"><span class="detail-label">Charged</span><span>${d.totalCharged}</span></div>
        <div class="detail-row"><span class="detail-label">Mandates</span><span style="color:#22c55e">Cart + Payment verified ✓</span></div>
        ${d.orderUrl ? `<div class="detail-row"><span class="detail-label">Content</span><a href="${d.orderUrl}" style="color:#6366f1;text-decoration:none;font-size:12px">Read purchased articles →</a></div>` : ''}
        ${d.purchasedItems?.length ? `
        <div class="content-block">
          <div class="content-title">Purchased Items (mandate-authorized)</div>
          ${d.purchasedItems.map(i => `
            <div style="margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid #1a1a1a">
              <div style="color:#a5b4fc;font-size:12px;font-weight:600;margin-bottom:6px">${i.title}</div>
              <div style="color:#888;font-size:12px;line-height:1.6">${i.body ? i.body.slice(0, 200) + '…' : ''}</div>
              ${d.orderUrl ? `<a href="${d.orderUrl}" style="color:#6366f1;font-size:11px;text-decoration:none;display:inline-block;margin-top:6px">Read full article →</a>` : ''}
            </div>`).join('')}
        </div>` : ''}`,
    },
  ];

  res.send(`<!DOCTYPE html>
<html>
<head>
  <title>Payment Protocol Report</title>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'SF Mono', 'Fira Code', monospace; font-size: 13px; line-height: 1.6; background: #080808; color: #ddd; padding: 48px 24px 80px; }
    .container { max-width: 800px; margin: 0 auto; }
    h1 { color: #fff; font-size: 20px; margin-bottom: 6px; }
    .subtitle { color: #555; margin-bottom: 40px; }
    .section-label { font-size: 10px; text-transform: uppercase; letter-spacing: 2px; color: #555; margin-bottom: 12px; }
    .protocol-card { background: #111; border: 1px solid #222; border-radius: 10px; padding: 20px; margin-bottom: 16px; }
    .protocol-card.done { border-color: #22c55e22; }
    .protocol-card.pending { opacity: 0.5; }
    .card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
    .card-name { font-size: 15px; font-weight: 600; color: #fff; }
    .badge { font-size: 10px; padding: 2px 8px; border-radius: 100px; font-weight: 600; letter-spacing: 1px; }
    .detail-row { display: flex; gap: 12px; margin-bottom: 6px; align-items: baseline; font-size: 12px; }
    .detail-label { color: #555; min-width: 80px; flex-shrink: 0; }
    .content-block { margin-top: 14px; padding: 14px; background: #0a0a0a; border: 1px solid #1a1a1a; border-radius: 6px; }
    .content-title { color: #fff; font-size: 12px; font-weight: 600; margin-bottom: 8px; }
    .content-body { color: #888; font-size: 12px; line-height: 1.6; }
    .read-link { display: inline-block; margin-top: 8px; color: #22c55e; text-decoration: none; font-size: 12px; }
    .read-link:hover { text-decoration: underline; }
    .comparison { margin-top: 40px; }
    .comparison-table { width: 100%; border-collapse: collapse; font-size: 12px; }
    .comparison-table th { text-align: left; color: #555; font-weight: normal; padding: 8px 12px; border-bottom: 1px solid #1a1a1a; }
    .comparison-table td { padding: 10px 12px; border-bottom: 1px solid #111; vertical-align: top; }
    .comparison-table tr:last-child td { border-bottom: none; }
    .proto-cell { font-weight: 600; color: #fff; white-space: nowrap; }
    .insight { margin-top: 20px; padding: 16px; background: #111; border: 1px solid #222; border-radius: 8px; color: #aaa; font-size: 12px; line-height: 1.7; }
    .insight strong { color: #fff; }
    .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #1a1a1a; color: #444; font-size: 12px; }
    .footer a { color: #6366f1; text-decoration: none; }
  </style>
</head>
<body>
<div class="container">
  <h1>Payment Protocol Report</h1>
  <p class="subtitle">Token: ${req.params.token} &nbsp;·&nbsp; ${report.progress}</p>

  <div class="section-label">Results</div>

  ${protocolCards.map(({ id, label, color, description, data, render }) => `
  <div class="protocol-card ${data ? 'done' : 'pending'}">
    <div class="card-header">
      <span class="card-name">${label}</span>
      ${data
        ? `<span class="badge" style="background:${color}18;color:${color};border:1px solid ${color}30">Completed</span>`
        : `<span class="badge" style="background:#55555518;color:#555;border:1px solid #33333330">Pending</span>`}
    </div>
    <div style="color:#999;font-size:12px;margin-bottom:12px;line-height:1.5;font-style:italic">${description}</div>
    ${data ? render(data) : `<div style="color:#555;font-size:12px">Not yet completed — <a href="/agent-guide" style="color:#6366f1">see instructions</a></div>`}
  </div>`).join('')}

  ${allDone ? `
  <div class="comparison">
    <div class="section-label">Protocol Comparison</div>
    <table class="comparison-table">
      <tr>
        <th></th>
        <th>Model</th>
        <th>Auth</th>
        <th>Best For</th>
      </tr>
      <tr>
        <td class="proto-cell" style="color:#22c55e">x402</td>
        <td>${report.comparison.x402.model}</td>
        <td>${report.comparison.x402.auth}</td>
        <td>${report.comparison.x402.bestFor}</td>
      </tr>
      <tr>
        <td class="proto-cell" style="color:#eab308">MPP</td>
        <td>${report.comparison.mpp.model}</td>
        <td>${report.comparison.mpp.auth}</td>
        <td>${report.comparison.mpp.bestFor}</td>
      </tr>
      <tr>
        <td class="proto-cell" style="color:#6366f1">AP2</td>
        <td>${report.comparison.ap2.model}</td>
        <td>${report.comparison.ap2.auth}</td>
        <td>${report.comparison.ap2.bestFor}</td>
      </tr>
    </table>
    <div class="insight">
      <strong>Key insight:</strong> ${report.comparison.keyInsight}<br><br>
      <strong>Recommendation:</strong> ${report.comparison.recommendation}
    </div>
  </div>` : `<p style="color:#eab308;font-size:12px;margin-top:24px">Complete the remaining protocols to unlock the comparison. <a href="/agent-guide" style="color:#6366f1">Agent guide →</a></p>`}

  <div class="footer">
    <a href="/">← Back</a> &nbsp;·&nbsp; <a href="/report/${req.params.token}?json=1">JSON</a>
  </div>
</div>
</body>
</html>`);
});

module.exports = router;
