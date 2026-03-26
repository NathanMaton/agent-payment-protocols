/**
 * Real on-chain payment helpers using viem.
 * Supports Base mainnet and Base Sepolia (testnet).
 */

const { createPublicClient, createWalletClient, http, fallback } = require('viem');
const { base, baseSepolia } = require('viem/chains');
const { privateKeyToAccount } = require('viem/accounts');

const IS_MAINNET = process.env.NETWORK === 'mainnet';

const CHAIN = IS_MAINNET ? base : baseSepolia;

// USDC contract addresses
const USDC_ADDRESS = IS_MAINNET
  ? '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'  // Base mainnet
  : '0x036CbD53842c5426634e7929541eC2318f3dCF7e'; // Base Sepolia

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const USDC_ABI = [
  {
    name: 'transfer',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
];

// Public client for reading chain data (server-side verification)
// Uses multiple RPC endpoints to avoid propagation lag on any single node
const RPC_URLS = IS_MAINNET
  ? ['https://mainnet.base.org', 'https://base.llamarpc.com', 'https://1rpc.io/base']
  : ['https://sepolia.base.org', 'https://base-sepolia.llamarpc.com'];

const publicClient = createPublicClient({
  chain: CHAIN,
  transport: fallback(RPC_URLS.map(url => http(url))),
});

/**
 * Send USDC to a recipient.
 * Returns { hash, from } — waits for confirmation before returning.
 */
async function sendUSDC(privateKey, to, amountUnits) {
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({
    account,
    chain: CHAIN,
    transport: http(),
  });

  console.log(`  [wallet] Sending ${amountUnits} USDC units to ${to} on ${CHAIN.name}...`);

  const hash = await walletClient.writeContract({
    address: USDC_ADDRESS,
    abi: USDC_ABI,
    functionName: 'transfer',
    args: [to, BigInt(amountUnits)],
  });

  console.log(`  [wallet] tx submitted: ${hash}`);
  console.log(`  [wallet] Waiting for confirmation...`);

  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
  console.log(`  [wallet] Confirmed in block ${receipt.blockNumber}`);

  return { hash, from: account.address, receipt };
}

/**
 * Verify a USDC Transfer event in a confirmed transaction.
 * Used server-side to validate payment proofs.
 */
async function verifyUSDCTransfer(txHash, expectedTo, minAmountUnits) {
  try {
    // Retry up to 5x with backoff — public RPCs can lag behind confirmation
    let receipt;
    for (let i = 0; i < 5; i++) {
      receipt = await publicClient.getTransactionReceipt({ hash: txHash }).catch(() => null);
      if (receipt) break;
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
    }
    if (!receipt) receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });

    if (!receipt) return { valid: false, reason: 'Transaction not found' };
    if (receipt.status !== 'success') return { valid: false, reason: 'Transaction reverted' };

    for (const log of receipt.logs) {
      if (
        log.address.toLowerCase() !== USDC_ADDRESS.toLowerCase() ||
        log.topics[0] !== TRANSFER_TOPIC
      ) continue;

      // topics[2] is the `to` address (padded to 32 bytes)
      const toAddr = '0x' + log.topics[2].slice(26);
      if (toAddr.toLowerCase() !== expectedTo.toLowerCase()) continue;

      const amount = BigInt(log.data);
      if (amount < BigInt(minAmountUnits)) {
        return { valid: false, reason: `Amount too low: got ${amount}, need ${minAmountUnits}` };
      }

      return { valid: true, amount: amount.toString(), from: '0x' + log.topics[1].slice(26), txHash };
    }

    return { valid: false, reason: 'No matching USDC transfer found in tx logs' };
  } catch (err) {
    return { valid: false, reason: `Verification error: ${err.message}` };
  }
}

module.exports = { sendUSDC, verifyUSDCTransfer, USDC_ADDRESS, CHAIN, IS_MAINNET };
