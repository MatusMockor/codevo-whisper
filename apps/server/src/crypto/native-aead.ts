import { createCipheriv, createDecipheriv, getCiphers } from 'node:crypto';
import { setAeadProvider, type AeadProvider } from '@codevo-whisper/protocol';

const ALGORITHM = 'chacha20-poly1305';
const TAG_LENGTH = 16;

export const nodeAeadProvider: AeadProvider = {
  encrypt(key: Uint8Array, nonce: Uint8Array, ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_LENGTH });
    if (ad.byteLength > 0) {
      cipher.setAAD(ad, { plaintextLength: plaintext.byteLength });
    }
    const encrypted = cipher.update(plaintext);
    const final = cipher.final();
    const tag = cipher.getAuthTag();
    const out = Buffer.allocUnsafe(encrypted.byteLength + final.byteLength + TAG_LENGTH);
    encrypted.copy(out, 0);
    if (final.byteLength > 0) {
      final.copy(out, encrypted.byteLength);
    }
    tag.copy(out, encrypted.byteLength + final.byteLength);
    return out;
  },

  decrypt(key: Uint8Array, nonce: Uint8Array, ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    const bodyLength = ciphertext.byteLength - TAG_LENGTH;
    const body = ciphertext.subarray(0, bodyLength);
    const tag = ciphertext.subarray(bodyLength);
    const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_LENGTH });
    if (ad.byteLength > 0) {
      decipher.setAAD(ad, { plaintextLength: bodyLength });
    }
    decipher.setAuthTag(tag);
    const decrypted = decipher.update(body);
    const final = decipher.final();
    if (final.byteLength === 0) {
      return decrypted;
    }
    return Buffer.concat([decrypted, final]);
  },
};

let nativeSupport: boolean | null = null;

export function supportsNodeAead(): boolean {
  if (nativeSupport !== null) {
    return nativeSupport;
  }
  if (!getCiphers().includes(ALGORITHM)) {
    nativeSupport = false;
    return false;
  }
  try {
    const key = new Uint8Array(32);
    const nonce = new Uint8Array(12);
    const ad = new Uint8Array([1, 2, 3]);
    const plaintext = new Uint8Array([4, 5, 6, 7]);
    const sealed = nodeAeadProvider.encrypt(key, nonce, ad, plaintext);
    const opened = nodeAeadProvider.decrypt(key, nonce, ad, sealed);
    nativeSupport = opened.byteLength === plaintext.byteLength && opened.every((byte, index) => byte === plaintext[index]);
    return nativeSupport;
  } catch {
    nativeSupport = false;
    return false;
  }
}

export function enableNodeAeadIfSupported(): boolean {
  if (!supportsNodeAead()) {
    return false;
  }
  setAeadProvider(nodeAeadProvider);
  return true;
}
