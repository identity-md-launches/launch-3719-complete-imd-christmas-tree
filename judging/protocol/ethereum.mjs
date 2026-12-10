// Ethereum Keccak-256, with little-endian lanes and legacy Keccak padding.
const MASK = (1n << 64n) - 1n;
const ROTATION = [
  0, 1, 62, 28, 27,
  36, 44, 6, 55, 20,
  3, 10, 43, 25, 39,
  41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
];
const ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

function permute(state) {
  const parity = Array(5);
  const lanes = Array(25);
  for (const constant of ROUND_CONSTANTS) {
    for (let x = 0; x < 5; x++) {
      parity[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      const next = parity[(x + 1) % 5];
      const delta = parity[(x + 4) % 5] ^ (((next << 1n) & MASK) | (next >> 63n));
      for (let y = 0; y < 5; y++) {
        const index = x + 5 * y;
        const lane = state[index] ^ delta;
        const shift = BigInt(ROTATION[index]);
        lanes[y + 5 * ((2 * x + 3 * y) % 5)] = ((lane << shift) & MASK) | (lane >> (64n - shift));
      }
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) {
        state[y + x] = lanes[y + x] ^ (~lanes[y + (x + 1) % 5] & lanes[y + (x + 2) % 5]);
      }
    }
    state[0] ^= constant;
  }
}

export function keccak256(input) {
  const bytes = Buffer.from(input);
  const rate = 136;
  const padded = Buffer.alloc(bytes.length + rate - bytes.length % rate);
  bytes.copy(padded);
  padded[bytes.length] = 1;
  padded[padded.length - 1] |= 128;
  const state = Array(25).fill(0n);
  for (let block = 0; block < padded.length; block += rate) {
    for (let lane = 0; lane < rate / 8; lane++) {
      state[lane] ^= padded.readBigUInt64LE(block + lane * 8);
    }
    permute(state);
  }
  const digest = Buffer.alloc(32);
  for (let lane = 0; lane < 4; lane++) digest.writeBigUInt64LE(state[lane], lane * 8);
  return '0x' + digest.toString('hex');
}

export function requireThat(condition, message) {
  if (!condition) throw new TypeError(message);
}

export function uint(value, bits = 256) {
  const valid = typeof value === 'bigint' ||
    (typeof value === 'number' && Number.isSafeInteger(value)) ||
    (typeof value === 'string' && /^(0|[1-9][0-9]{0,77})$/.test(value));
  requireThat(valid, 'Expected a canonical unsigned integer');
  const integer = BigInt(value);
  requireThat(integer >= 0n && integer < (1n << BigInt(bits)), 'Unsigned integer out of range');
  return integer;
}

export function hex(value, bytes) {
  requireThat(typeof value === 'string' && value.length === 2 + bytes * 2 &&
    /^0x[0-9a-fA-F]+$/.test(value), `Expected 0x-prefixed ${bytes}-byte hex`);
  return value.toLowerCase();
}

export function word(value) {
  return uint(value).toString(16).padStart(64, '0');
}

export function hashWords(words) {
  return keccak256(Buffer.from(words.join(''), 'hex'));
}
