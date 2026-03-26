/**
 * AP2 Client — AI Agent acting on behalf of a user
 *
 * Demonstrates the full AP2 flow:
 *   1. Agent browses catalog on behalf of user
 *   2. Agent picks items and initiates checkout
 *   3. User's wallet issues a Cart Mandate VC (cryptographically signed)
 *   4. Agent presents the mandate to the merchant
 *   5. Merchant verifies signature and fulfills the order
 *
 * The Cart Mandate is the key — it's tamper-proof proof that the user approved
 * THIS exact cart. The merchant can verify it without calling back to the user.
 */

const { MandateIssuer } = require('./issuer');
const SERVER = 'http://localhost:3003';

// Simulate the user's wallet (in production: a mobile wallet app or browser extension)
const userWallet = new MandateIssuer('nathan-maton');

async function get(path) {
  const res = await fetch(`${SERVER}${path}`);
  return res.json();
}

async function post(path, body) {
  const res = await fetch(`${SERVER}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function run() {
  console.log(`\n${'='.repeat(55)}`);
  console.log('  AP2 (Agent Payments Protocol) DEMO');
  console.log(`${'='.repeat(55)}`);
  console.log(`\n  User DID: ${userWallet.did}`);

  // --- Step 1: Browse catalog ---
  console.log('\n[1] Agent fetching catalog...');
  const catalog = await get('/catalog');
  console.log(`    Found ${catalog.items.length} items at ${catalog.merchant}:`);
  for (const item of catalog.items) {
    console.log(`      - [${item.id}] ${item.name} ($${item.price})`);
  }

  // Agent selects two items for the user
  const selectedIds = ['rpt-001', 'rpt-002'];
  console.log(`\n    Agent selected: ${selectedIds.join(', ')}`);

  // --- Step 2: Initiate checkout ---
  console.log('\n[2] Initiating checkout...');
  const { data: checkout } = await post('/checkout/initiate', { itemIds: selectedIds });
  console.log(`    Cart total: $${checkout.cart.totalAmount} ${checkout.cart.currency}`);
  console.log(`    Items:`);
  for (const item of checkout.cart.items) {
    console.log(`      - ${item.name}: $${item.price}`);
  }

  // --- Step 3: User signs Cart Mandate ---
  console.log('\n[3] Requesting user signature on Cart Mandate...');
  console.log('    (In production: wallet app shows cart for user to approve)');

  const cartMandate = userWallet.issueCartMandate({
    ...checkout.cart,
    agentId: 'research-agent-v1',
  });

  console.log(`\n    Cart Mandate issued:`);
  console.log(`      id:          ${cartMandate.id}`);
  console.log(`      issuer:      ${cartMandate.issuer}`);
  console.log(`      expires:     ${cartMandate.expirationDate}`);
  console.log(`      proof type:  ${cartMandate.proof.type}`);
  console.log(`      signature:   ${cartMandate.proof.signature.slice(0, 40)}...`);

  // User also issues a Payment Mandate (signals AI-agent involvement to payment network)
  const paymentMandate = userWallet.issuePaymentMandate({
    cartMandateId: cartMandate.id,
    paymentMethod: {
      type: 'stablecoin',
      token: 'USDC',
      network: 'base-sepolia',
      walletAddress: '0x742d35Cc6634C0532925a3b844Bc454e4438f44e',
    },
    agentId: 'research-agent-v1',
  });
  const pm = paymentMandate.credentialSubject.mandate.paymentMethod;
  console.log(`\n    Payment Mandate issued (for payment network):`);
  console.log(`      type:         ${paymentMandate.credentialSubject.mandate.type}`);
  console.log(`      userPresence: ${paymentMandate.credentialSubject.mandate.userPresence}`);
  console.log(`      payment rail: ${pm.token} on ${pm.network}`);
  console.log(`      from wallet:  ${pm.walletAddress}`);

  // --- Step 4: Agent submits mandates to merchant ---
  console.log('\n[4] Submitting mandates to merchant...');
  const { status, data: order } = await post('/checkout/complete', {
    cartMandate,
    paymentMandate,
  });

  console.log(`    Response: ${status}`);

  if (status === 200) {
    console.log('\n[5] Order fulfilled!');
    console.log(`    Order ID: ${order.orderId}`);
    console.log(`    Charged:  $${order.totalCharged} ${order.currency}`);
    console.log(`    Mandates verified: cart=${order.verifiedMandates.cart}, payment=${order.verifiedMandates.payment}`);
    console.log('\n    Download links:');
    for (const link of order.downloadLinks) {
      console.log(`      ${link.itemId}: ${link.url}`);
    }
  } else {
    console.log('    Error:', order);
  }

  // --- Bonus: Show what happens with a tampered mandate ---
  console.log('\n[BONUS] Attempting purchase with tampered Cart Mandate...');
  const tamperedMandate = JSON.parse(JSON.stringify(cartMandate));
  tamperedMandate.credentialSubject.mandate.totalAmount = 0.01; // try to change price

  const { status: s2, data: d2 } = await post('/checkout/complete', { cartMandate: tamperedMandate });
  console.log(`    Response: ${s2} — ${d2.error || 'unexpected success'}`);
  console.log(`    Reason:   ${d2.reason || '(none)'}`);
  console.log('\n    Key insight: modifying the mandate body invalidates the signature.');
  console.log('    The user\'s cryptographic approval covers the EXACT items and price.');
}

run().catch(console.error);
