/**
 * AP2 Mandate Issuer — Simulates the User's Wallet
 *
 * In AP2, the user's wallet (or identity provider) issues Verifiable Credentials
 * called "Mandates" that cryptographically prove user authorization for a
 * specific purchase. This is the key innovation: non-repudiable proof of intent.
 *
 * Real AP2 uses the W3C Verifiable Credentials spec + DID documents.
 * Here we use Node's built-in Ed25519 crypto to simulate VC issuance + verification.
 *
 * Two mandate types:
 *   CartMandate    — approves specific items + exact price (presented to merchant)
 *   PaymentMandate — signals AI agent involvement to the payment network/issuer
 */

const crypto = require('crypto');

class MandateIssuer {
  constructor(userId = 'user-001') {
    // Ed25519 keypair represents the user's wallet key
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.did = `did:key:${userId}-${crypto.randomBytes(4).toString('hex')}`;
    this.userId = userId;
  }

  /**
   * Issue a Cart Mandate — the user signs off on a specific cart.
   * This is what gets presented to the merchant.
   */
  issueCartMandate(cart) {
    const mandate = {
      '@context': [
        'https://www.w3.org/2018/credentials/v1',
        'https://ap2-protocol.org/contexts/v1',
      ],
      type: ['VerifiableCredential', 'CartMandate'],
      id: `urn:uuid:${crypto.randomUUID()}`,
      issuer: this.did,
      issuanceDate: new Date().toISOString(),
      expirationDate: new Date(Date.now() + 5 * 60 * 1000).toISOString(), // 5 min TTL
      credentialSubject: {
        id: this.did,
        mandate: {
          type: 'CartMandate',
          items: cart.items,
          totalAmount: cart.totalAmount,
          currency: cart.currency,
          merchant: cart.merchant,
          agentId: cart.agentId,
        },
      },
    };

    const payload = JSON.stringify(mandate);
    const signature = crypto.sign(null, Buffer.from(payload), this.privateKey);

    return {
      ...mandate,
      proof: {
        type: 'Ed25519Signature2020',
        verificationMethod: `${this.did}#key-1`,
        created: new Date().toISOString(),
        // Include public key so merchant can verify without a DID resolver
        publicKey: this.publicKey.export({ type: 'spki', format: 'pem' }),
        signature: signature.toString('base64'),
      },
    };
  }

  /**
   * Issue a Payment Mandate — shared with the payment network.
   * Signals that an AI agent initiated this transaction on behalf of a user.
   */
  issuePaymentMandate({ cartMandateId, paymentMethod, agentId }) {
    const mandate = {
      '@context': ['https://www.w3.org/2018/credentials/v1', 'https://ap2-protocol.org/contexts/v1'],
      type: ['VerifiableCredential', 'PaymentMandate'],
      id: `urn:uuid:${crypto.randomUUID()}`,
      issuer: this.did,
      issuanceDate: new Date().toISOString(),
      credentialSubject: {
        id: this.did,
        mandate: {
          type: 'PaymentMandate',
          cartMandateId,
          paymentMethod,
          agentId,
          userPresence: 'delegated', // user authorized agent to act on their behalf
        },
      },
    };

    const payload = JSON.stringify(mandate);
    const signature = crypto.sign(null, Buffer.from(payload), this.privateKey);

    return {
      ...mandate,
      proof: {
        type: 'Ed25519Signature2020',
        verificationMethod: `${this.did}#key-1`,
        created: new Date().toISOString(),
        publicKey: this.publicKey.export({ type: 'spki', format: 'pem' }),
        signature: signature.toString('base64'),
      },
    };
  }
}

/**
 * Verify any mandate's signature and expiration.
 * In production: also resolve the DID document to get the public key.
 */
function verifyMandate(mandate) {
  try {
    const { proof, ...mandateBody } = mandate;

    // Check expiration (Cart Mandates have TTLs)
    if (mandate.expirationDate && new Date(mandate.expirationDate) < new Date()) {
      return { valid: false, reason: 'Mandate has expired' };
    }

    // Verify cryptographic signature
    const payload = JSON.stringify(mandateBody);
    const signature = Buffer.from(proof.signature, 'base64');
    const publicKey = crypto.createPublicKey(proof.publicKey);
    const valid = crypto.verify(null, Buffer.from(payload), publicKey, signature);

    return {
      valid,
      reason: valid ? 'Signature valid' : 'Signature verification failed',
      issuer: mandate.issuer,
      type: mandate.type,
    };
  } catch (err) {
    return { valid: false, reason: `Verification error: ${err.message}` };
  }
}

module.exports = { MandateIssuer, verifyMandate };
