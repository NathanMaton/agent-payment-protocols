/**
 * MPP Client — Agent with Pre-Authorized Budget
 *
 * Demonstrates an agent creating a session once, then streaming many
 * micropayments within the budget — no re-authorization per call.
 */

const SERVER = 'http://localhost:3002';

async function post(path, body, headers = {}) {
  const res = await fetch(`${SERVER}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function run() {
  console.log(`\n${'='.repeat(55)}`);
  console.log('  MPP (Machine Payments Protocol) DEMO');
  console.log(`${'='.repeat(55)}`);

  // --- Step 1: Create a session with a $0.50 budget ---
  // paymentMethod links a real payment rail at session creation time.
  // In production this would trigger a pre-authorization on the chosen rail:
  //   Stripe   -> card pre-auth
  //   Tempo    -> stablecoin wallet lock
  //   Lightspark -> Lightning channel reserve
  const paymentMethod = {
    provider: 'Tempo',
    type: 'stablecoin',
    token: 'USDC',
    network: 'base-sepolia',
    walletAddress: '0x742d35Cc6634C0532925a3b844Bc454e4438f44e',
  };

  console.log('\n[1] Creating payment session (budget: $0.50)...');
  console.log(`    Payment rail: ${paymentMethod.provider} (${paymentMethod.token} on ${paymentMethod.network})`);
  const { data: session } = await post('/sessions', {
    agentId: 'research-agent-v1',
    spendingLimit: 0.50,
    currency: 'USD',
    description: 'Batch content processing job',
    paymentMethod,
  });
  console.log(`    Token: ${session.sessionToken}`);
  console.log(`    Rail:  ${session.paymentMethod.provider} - ${session.paymentMethod.token}/${session.paymentMethod.network}`);
  console.log(`    Limit: $${session.spendingLimit} ${session.currency}`);

  const headers = { 'mpp-session-token': session.sessionToken };

  // --- Step 2: Stream micropayments within the session ---
  console.log('\n[2] Running agent tasks (each debits the session)...\n');

  const tasks = [
    {
      label: 'Summarize article',
      path: '/api/summarize',
      body: { text: 'The Federal Reserve held interest rates steady for the third consecutive meeting, citing continued progress on inflation but cautioning that further data is needed before cuts.' },
    },
    {
      label: 'Embed document',
      path: '/api/embed',
      body: { text: 'AI agent payment infrastructure' },
    },
    {
      label: 'Translate to Spanish',
      path: '/api/translate',
      body: { text: 'Interest rates remain unchanged.', targetLang: 'Spanish' },
    },
    {
      label: 'Analyze sentiment',
      path: '/api/analyze',
      body: { text: 'The new payment protocol is elegant and easy to integrate.' },
    },
    {
      label: 'Summarize second article',
      path: '/api/summarize',
      body: { text: 'Stripe and Tempo announced MPP, a session-based machine payments protocol designed for AI agent workflows.' },
    },
    {
      label: 'One more translate (should hit limit)',
      path: '/api/translate',
      body: { text: 'This request may exceed the budget.', targetLang: 'French' },
    },
  ];

  for (const task of tasks) {
    const { status, data } = await post(task.path, task.body, headers);
    const icon = status === 200 ? '  ' : 'X ';
    const result = status === 200 ? JSON.stringify(data.result).slice(0, 60) : data.error;
    const cost = status === 200 ? `$${data.cost}` : 'blocked';
    console.log(`  ${icon} ${task.label.padEnd(35)} ${cost.padStart(6)}   ${result}`);
  }

  // --- Step 3: Inspect session balance ---
  const sessionRes = await fetch(`${SERVER}/sessions/${session.sessionToken}`);
  const final = await sessionRes.json();
  console.log(`\n[3] Session summary:`);
  console.log(`    Spent:     $${final.spent.toFixed(2)}`);
  console.log(`    Remaining: $${final.remaining.toFixed(2)}`);
  console.log(`    Calls:     ${final.transactions.length}`);
  console.log(`\n    Transaction log:`);
  for (const tx of final.transactions) {
    console.log(`      ${tx.at.slice(11, 19)}  ${tx.endpoint.padEnd(20)}  $${tx.amount}`);
  }
}

run().catch(console.error);
