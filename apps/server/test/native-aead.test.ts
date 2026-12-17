import { CipherState, NoiseError, setAeadProvider } from '@codevo-whisper/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { enableNodeAeadIfSupported, nodeAeadProvider, supportsNodeAead } from '../src/crypto/native-aead';

describe('native Node AEAD provider', () => {
  afterEach(() => {
    setAeadProvider(null);
  });

  it('detects support on Node OpenSSL and round-trips empty, non-empty, and AAD frames', () => {
    expect(supportsNodeAead()).toBe(true);
    expect(enableNodeAeadIfSupported()).toBe(true);

    const key = new Uint8Array(32).fill(7);
    const nonce = new Uint8Array(12);
    nonce[4] = 1;

    for (const [ad, plaintext] of [
      [new Uint8Array(0), new Uint8Array(0)],
      [new Uint8Array([1, 2, 3]), new Uint8Array(0)],
      [new Uint8Array(0), new Uint8Array([10, 20, 30, 40])],
      [new Uint8Array([9, 8, 7]), new Uint8Array(32_000).fill(0xab)],
    ] as const) {
      const ciphertext = nodeAeadProvider.encrypt(key, nonce, ad, plaintext);
      expect(ciphertext.byteLength).toBe(plaintext.byteLength + 16);
      const opened = nodeAeadProvider.decrypt(key, nonce, ad, ciphertext);
      expect(new Uint8Array(opened)).toEqual(plaintext);
    }
  });

  it('interoperates byte-for-byte with the default @noble/ciphers AEAD', () => {
    const key = new Uint8Array(32).map((_, index) => index);
    const ad = new TextEncoder().encode('vesper-aad');
    const payload = new TextEncoder().encode('hello from electron boringssl to node openssl');

    setAeadProvider(null);
    const nobleSender = new CipherState(key);
    const fromNoble = nobleSender.encryptWithAd(ad, payload);

    setAeadProvider(nodeAeadProvider);
    const nodeReceiver = new CipherState(key);
    expect(new Uint8Array(nodeReceiver.decryptWithAd(ad, fromNoble))).toEqual(payload);

    const nodeSender = new CipherState(key);
    const fromNode = nodeSender.encryptWithAd(ad, payload);

    setAeadProvider(null);
    const nobleReceiver = new CipherState(key);
    expect(new Uint8Array(nobleReceiver.decryptWithAd(ad, fromNode))).toEqual(payload);

    const tampered = new Uint8Array(fromNode);
    const lastIndex = tampered.length - 1;
    tampered[lastIndex] = (tampered[lastIndex] ?? 0) ^ 0xff;
    setAeadProvider(nodeAeadProvider);
    const badReceiver = new CipherState(key);
    expect(() => badReceiver.decryptWithAd(ad, tampered)).toThrow(NoiseError);
  });
});
