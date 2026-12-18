// test123 site crypto: AES-256-GCM with a key from PBKDF2-SHA256.
// Same format as site-sync.ps1 writes. Only ciphertext is ever stored in the repo.
//
// data/keyinfo.json   { v, kdf:"PBKDF2-SHA256", iter, salt }      (public, no secret)
// data/*.enc.json     { v, alg:"AES-256-GCM", iv, ct }            (ct = ciphertext || 16-byte tag)
//
// One random salt per site, so a remembered key keeps working after each sync.
// Every file gets a fresh random 12-byte IV.
'use strict';

const SiteCrypto = (() => {
  const MIN_ITER = 300000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function b64(bytes) {
    let s = '';
    const a = new Uint8Array(bytes);
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(str) {
    const s = atob(str);
    const a = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }

  async function deriveRaw(password, keyinfo) {
    if (!keyinfo || keyinfo.kdf !== 'PBKDF2-SHA256') throw new Error('Unknown key format');
    if (!(keyinfo.iter >= MIN_ITER)) throw new Error('Key iterations too low');
    const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: unb64(keyinfo.salt), iterations: keyinfo.iter }, base, 256);
    return new Uint8Array(bits);
  }

  function importRaw(raw) {
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  // Throws on a wrong key (GCM tag check fails).
  async function decryptJson(key, envelope) {
    if (!envelope || envelope.alg !== 'AES-256-GCM') throw new Error('Unknown file format');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(envelope.iv) }, key, unb64(envelope.ct));
    return JSON.parse(dec.decode(pt));
  }

  async function encryptJson(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj, null, 1)));
    return { v: 1, alg: 'AES-256-GCM', iv: b64(iv), ct: b64(ct) };
  }

  return { deriveRaw, importRaw, decryptJson, encryptJson, b64, unb64, MIN_ITER };
})();
