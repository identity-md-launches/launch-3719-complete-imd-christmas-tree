// One x402 Permit2 payment plus the IdentityMD quote approval, both signed in the requester's own wallet.
// This process never holds a key: it builds what the wallet signs with the pinned x402 client and checks
// the signatures that come back. The gift pool is ETH in the tree contract and is never involved.
import { x402Client } from '@x402/core/client';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { recoverTypedDataAddress } from 'viem';
import { canon, ensure, json, lower, sha256 } from './util.mjs';

const PLACEHOLDER = '0x' + '00'.repeat(65);
const plain = value => JSON.parse(json(value));

/** The quote must charge exactly what the pinned configuration allows, or it is refused before it is shown. */
export function checkQuote(quote, config, action, now = Math.floor(Date.now() / 1000)) {
  const p = quote?.payment ?? {};
  const pin = config.payment;
  ensure(quote.action === action, 'quote_mismatch', 'The quote is for another action', 502);
  ensure(p.network === pin.network && lower(p.asset) === pin.asset && lower(p.payTo) === pin.payTo && p.decimals === pin.decimals && p.scheme === 'exact',
    'quote_mismatch', 'The quote names another network, token or recipient', 502);
  ensure(/^[1-9][0-9]*$/.test(p.amount) && BigInt(p.amount) <= BigInt(pin.maxAmount), 'fee_over_limit', `The quoted fee ${p.amount} is above the approved maximum`, 409);
  ensure(/^[0-9a-f]{64}$/.test(quote.quoteHash) && Number.isSafeInteger(quote.expiresAt) && quote.expiresAt > now, 'quote_expired', 'The quote has expired', 410);
  return quote;
}

export function feeView(quote, config) {
  const { amount, asset, payTo, network } = quote.payment;
  const units = BigInt(amount), one = 10n ** BigInt(config.payment.decimals);
  const fraction = (units % one).toString().padStart(config.payment.decimals, '0').replace(/0+$/, '');
  return { amount, display: `${units / one}${fraction ? '.' + fraction : ''} ${config.payment.symbol}`, asset, payTo, network,
    expiresAt: quote.expiresAt, quoteHash: quote.quoteHash, resultGuaranteed: false, paidFrom: 'requester wallet, never the gift pool',
    networkGas: 'paid by the IMD facilitator for the payment itself; a first Permit2 allowance for IMD costs the requester gas' };
}

/** Builds the Permit2 typed data with the stock client, capturing what it would have signed. */
export async function preparePayment(challenge, quote, payer, input) {
  const req = challenge.accepts?.[0];
  ensure(challenge.accepts?.length === 1 && canon(plain(challenge.quote)) === canon(plain(quote)), 'challenge_mismatch', 'The challenge carries another quote', 502);
  ensure(req.scheme === 'exact' && req.network === quote.payment.network && lower(req.asset) === lower(quote.payment.asset) && req.amount === quote.payment.amount &&
    lower(req.payTo) === lower(quote.payment.payTo) && req.extra?.assetTransferMethod === 'permit2', 'challenge_mismatch', 'The payment terms differ from the quote', 502);
  // The plane echoes the pinned input. Everything we asked for must be in it unchanged; it may only add defaults.
  if (challenge.input) for (const [key, value] of Object.entries(input)) {
    ensure(canon(plain(challenge.input[key] ?? null)) === canon(plain(value)), 'challenge_mismatch', `The pinned input changed ${key}`, 502);
  }
  let typed;
  const signer = { address: payer, signTypedData: async data => { typed = data; return PLACEHOLDER; } };
  // The stock client refuses any token outside its own list. Allow the quoted token only, up to the quoted fee.
  const client = x402Client.fromConfig({ schemes: [{ network: req.network, client: new ExactEvmScheme(signer) }],
    spendControls: { allowedAssets: [{ network: req.network, asset: req.asset, maxAmountPerPayment: quote.payment.amount }] } });
  const { extensions, ...generated } = await client.createPaymentPayload({ x402Version: 2, resource: challenge.resource, accepts: [req] });
  const payment = plain({ ...generated, accepted: req });
  ensure(typed?.primaryType === 'PermitWitnessTransferFrom' && payment.payload.signature === PLACEHOLDER, 'payment_shape', 'Unexpected x402 payload', 500);
  ensure(Number(payment.payload.permit2Authorization.deadline) < quote.expiresAt, 'quote_too_close_to_expiry', 'Too little time is left on this quote. Ask for a new one.', 409);
  return { payment, typedData: withDomainTypes(plain(typed)), resourceUrl: challenge.resourceUrl, requesterScopeHash: challenge.requesterScopeHash };
}

function withDomainTypes(typed) {
  const all = [['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address']];
  return { ...typed, types: { EIP712Domain: all.filter(([n]) => n in typed.domain).map(([name, type]) => ({ name, type })), ...typed.types } };
}

async function signedBy(typed, signature, payer, what) {
  const { EIP712Domain, ...types } = typed.types;
  let who;
  try { who = await recoverTypedDataAddress({ ...typed, types, signature }); } catch { who = null; }
  ensure(who && lower(who) === lower(payer), 'invalid_signature', `The ${what} signature is not from the paying wallet`, 400);
}

/** Puts the payment signature in place and returns the second thing to sign: the approval of that exact payment. */
export async function approveQuote(prepared, quote, payer, signature) {
  await signedBy(prepared.typedData, signature, payer, 'payment');
  const payment = { ...prepared.payment, payload: { ...prepared.payment.payload, signature } };
  const typedData = withDomainTypes(plain({
    domain: { name: 'IdentityMD Paid Action', version: '1', chainId: Number(quote.payment.network.slice(7)) },
    primaryType: 'QuoteApproval',
    types: { QuoteApproval: [['resource', 'string'], ['requesterScopeHash', 'bytes32'], ['quoteId', 'string'], ['quoteHash', 'bytes32'], ['paymentHash', 'bytes32'],
      ['action', 'string'], ['asset', 'address'], ['amount', 'uint256'], ['payTo', 'address'], ['expiresAt', 'uint256']].map(([name, type]) => ({ name, type })) },
    message: { resource: prepared.resourceUrl, requesterScopeHash: '0x' + prepared.requesterScopeHash, quoteId: quote.id, quoteHash: '0x' + quote.quoteHash,
      paymentHash: '0x' + sha256(canon(payment)), action: quote.action, asset: quote.payment.asset, amount: quote.payment.amount, payTo: quote.payment.payTo,
      expiresAt: String(quote.expiresAt) },
  }));
  return { payment, typedData };
}

/** The exact bytes to submit. They are stored before they are sent, so a retry is always byte-identical. */
export async function submission(approval, payer, quoteSignature) {
  await signedBy(approval.typedData, quoteSignature, payer, 'quote approval');
  return { header: encodePaymentSignatureHeader(approval.payment), body: JSON.stringify({ quoteSignature }) };
}
