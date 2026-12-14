import { base32Decode, base32Encode, decryptSecret, deriveKey, encryptSecret, totpAt, verifyTotp } from './totp.js';

// Vektor uji RFC 6238 (SHA-1), 6 digit terakhir.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it('base32 bolak-balik', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
  });

  it('sesuai vektor RFC 6238', () => {
    expect(totpAt(RFC_SECRET, new Date(59_000))).toBe('287082');
    expect(totpAt(RFC_SECRET, new Date(1_111_111_109_000))).toBe('081804');
    expect(totpAt(RFC_SECRET, new Date(1_234_567_890_000))).toBe('005924');
  });

  it('menerima ±1 langkah dan menolak langkah yang sudah dipakai', () => {
    const now = new Date(1_111_111_109_000);
    const prev = totpAt(RFC_SECRET, new Date(now.getTime() - 30_000));
    const step = verifyTotp(RFC_SECRET, prev, now);
    expect(step).not.toBeNull();
    expect(verifyTotp(RFC_SECRET, prev, now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, new Date(now.getTime() - 120_000)), now)).toBeNull();
  });

  it('enkripsi secret bolak-balik dan gagal dengan kunci lain', () => {
    const enc = encryptSecret(RFC_SECRET, deriveKey('a'));
    expect(decryptSecret(enc, deriveKey('a'))).toBe(RFC_SECRET);
    expect(() => decryptSecret(enc, deriveKey('b'))).toThrow();
  });
});
