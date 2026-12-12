// 웹 푸시 보내기 (RFC 8291 aes128gcm 암호화 + RFC 8292 VAPID 서명)
// 외부 라이브러리 없이 Workers의 WebCrypto만 써요.

const enc = new TextEncoder();

export function b64uDecode(s) {
  const b = atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
export function b64uEncode(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8));
}

// 알림 내용을 받는 사람의 키로 암호화해요
export async function encryptPayload(p256dh, authSecret, payload) {
  const uaPublic = b64uDecode(p256dh), auth = b64uDecode(authSecret);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(auth, ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plain = concat(enc.encode(payload), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  return concat(header, asPublic, cipher);
}

// VAPID: "이 알림은 Abide 서버가 보냈어요"라는 서명
export async function vapidSigner(publicKey, privateKey, subject) {
  const pub = b64uDecode(publicKey);
  const jwk = { kty: "EC", crv: "P-256", d: privateKey, x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const cache = new Map();
  return async function authHeader(endpoint) {
    const aud = new URL(endpoint).origin;
    if (cache.has(aud)) return cache.get(aud);
    const head = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const body = b64uEncode(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head + "." + body));
    const h = `vapid t=${head}.${body}.${b64uEncode(sig)}, k=${publicKey}`;
    cache.set(aud, h);
    return h;
  };
}

// 한 사람에게 보내기. 돌려주는 값: HTTP 상태 번호 (404·410이면 구독이 끝난 것)
export async function sendPush(sub, payload, authHeader, { ttl = 6 * 3600, urgency = "high", topic } = {}) {
  const body = await encryptPayload(sub.p256dh, sub.auth, payload);
  const headers = {
    "Authorization": await authHeader(sub.endpoint),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    "TTL": String(ttl),
    "Urgency": urgency
  };
  if (topic) headers["Topic"] = topic;
  const r = await fetch(sub.endpoint, { method: "POST", headers, body });
  return r.status;
}
