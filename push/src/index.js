// Abide 알림 서버 (Cloudflare Worker, 무료 플랜)
// - 앱이 휴대폰의 알림 주소(구독)와 설정(QT 시간, 일정 알림)을 /sub 로 보내 저장해요.
// - 5분마다 깨어나서, 지금이 누군가의 "QT 10분 전"이거나 "일정 알림 시간"이면 알림을 보내요.
// - 오늘 일정과 QT 본문은 Firebase(Firestore)의 공개 데이터에서 읽어요.

import { DurableObject } from "cloudflare:workers";
import { sendPush, vapidSigner } from "./webpush.js";
import { occurrencesOn, evLine, evTime, qtFallback, dateLabel } from "./content.js";

const BATCH = 8;          // 한 번에 보내는 알림 수 (무료 플랜 CPU 한도 안에서)
const QT_BEFORE = 10;     // QT 몇 분 전에 알릴지
const PUSH_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//i;

const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ "content-type": "application/json; charset=utf-8" }, cors) });
const hhmm = s => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const toMin = s => +s.slice(0, 2) * 60 + +s.slice(3, 5);

async function idOf(endpoint) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, "0")).join("");
}
function validTz(tz) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch (e) { return "Asia/Seoul"; }
}
// 어떤 시각(ms)을 그 사람 시간대의 날짜·분으로
function localParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}

/* ---------- 구독 저장소: 모든 구독을 하나의 저장소(SQLite)에 ---------- */
export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS subs (
      id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      tz TEXT NOT NULL, ev INTEGER NOT NULL, ev_time TEXT NOT NULL, qt TEXT NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, fails INTEGER NOT NULL DEFAULT 0)`);
  }
  upsert(s) {
    const now = Date.now();
    this.sql.exec(`INSERT INTO subs (id, endpoint, p256dh, auth, tz, ev, ev_time, qt, created, updated, fails) VALUES (?,?,?,?,?,?,?,?,?,?,0)
      ON CONFLICT(id) DO UPDATE SET endpoint=excluded.endpoint, p256dh=excluded.p256dh, auth=excluded.auth, tz=excluded.tz,
      ev=excluded.ev, ev_time=excluded.ev_time, qt=excluded.qt, updated=excluded.updated, fails=0`,
      s.id, s.endpoint, s.p256dh, s.auth, s.tz, s.ev ? 1 : 0, s.ev_time, s.qt, now, now);
    return true;
  }
  get(id) { return this.sql.exec("SELECT * FROM subs WHERE id = ?", id).toArray()[0] || null; }
  remove(id) { this.sql.exec("DELETE FROM subs WHERE id = ?", id); return true; }
  all() { return this.sql.exec("SELECT * FROM subs").toArray(); }
  count() { return this.sql.exec("SELECT COUNT(*) AS n FROM subs").one().n; }
  // 보내기 결과 반영: 끝난 구독은 지우고, 계속 실패하는 구독도 정리해요
  report(gone, failed, ok) {
    for (const id of gone) this.sql.exec("DELETE FROM subs WHERE id = ?", id);
    for (const id of failed) this.sql.exec("UPDATE subs SET fails = fails + 1 WHERE id = ?", id);
    for (const id of ok) this.sql.exec("UPDATE subs SET fails = 0 WHERE id = ? AND fails > 0", id);
    this.sql.exec("DELETE FROM subs WHERE fails >= 30");
    return true;
  }
}

/* ---------- 보내는 일꾼: 알림 몇 개씩 나눠서 보내요 ---------- */
export class Sender extends DurableObject {
  async send(items) {
    const auth = await vapidSigner(this.env.VAPID_PUBLIC_KEY, this.env.VAPID_PRIVATE_KEY, this.env.VAPID_SUBJECT);
    return sendAll(items, auth);
  }
}
async function sendAll(items, auth) {
  const res = { gone: [], failed: [], ok: [] };
  await Promise.all(items.map(async it => {
    try {
      const st = await sendPush(it.sub, JSON.stringify(it.msg), auth, { topic: it.msg.topic });
      if (st === 404 || st === 410) res.gone.push(it.sub.id);
      else if (st >= 200 && st < 300) res.ok.push(it.sub.id);
      else { res.failed.push(it.sub.id); console.log("push fail", st, new URL(it.sub.endpoint).host); }
    } catch (e) { res.failed.push(it.sub.id); console.log("push error", String(e)); }
  }));
  return res;
}
const store = env => env.STORE.get(env.STORE.idFromName("main"));

/* ---------- Firebase 공개 데이터 읽기 ---------- */
function fsVal(v) {
  if (!v) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fsVal);
  if ("nullValue" in v) return null;
  return undefined;
}
function fsDoc(d) { const o = {}; for (const [k, v] of Object.entries(d.fields || {})) o[k] = fsVal(v); return o; }
function fsBase(env) { return `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT}/databases/(default)/documents`; }
async function loadEvents(env) {
  const out = []; let token = "";
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${fsBase(env)}/events?pageSize=300&key=${env.FIREBASE_API_KEY}${token ? "&pageToken=" + encodeURIComponent(token) : ""}`);
    if (!r.ok) throw new Error("events " + r.status);
    const j = await r.json();
    for (const d of j.documents || []) out.push(fsDoc(d));
    if (!j.nextPageToken) break; token = j.nextPageToken;
  }
  return out;
}
async function loadQt(env, ym) {
  try {
    const r = await fetch(`${fsBase(env)}/qt/${ym}?key=${env.FIREBASE_API_KEY}`);
    if (r.ok) { const d = fsDoc(await r.json()); if (Array.isArray(d.days)) return d.days; }
  } catch (e) {}
  return qtFallback(ym);
}

/* ---------- 알림 문구 ---------- */
function eventsBody(list) { return list.map(evLine).join("\n"); }
function dueFor(sub, nowMs) {
  const tz = sub.tz, here = localParts(nowMs, tz);
  const evDue = sub.ev && here.min === toMin(sub.ev_time);
  // 5분마다 깨어나므로, QT 시간 10분 전과 같거나 그보다 조금 이른 5분 단위 시각에 보내요 (7:03 → 6:50)
  const qtDue = hhmm(sub.qt) && here.min === ((Math.floor((toMin(sub.qt) - QT_BEFORE) / 5) * 5) + 1440) % 1440;
  if (!evDue && !qtDue) return null;
  return { evDue, qtDue, evDate: here.date, qtDate: localParts(nowMs + 15 * 60000, tz).date };
}

async function tick(env, nowMs) {
  const subs = await store(env).all();
  const due = [];
  if (env.DEBUG) console.log("now", new Date(nowMs).toISOString(), JSON.stringify(subs.map(s => [s.tz, s.qt, localParts(nowMs, s.tz)])));
  for (const s of subs) { const m = dueFor(s, nowMs); if (m) due.push([s, m]); }
  if (!due.length) return { subs: subs.length, sent: 0 };

  let events = null; const qtCache = new Map();
  const eventsOn = async date => { if (!events) events = await loadEvents(env).catch(e => { console.log(String(e)); return []; }); return occurrencesOn(events, date); };
  const qtOn = async date => { const ym = date.slice(0, 7); if (!qtCache.has(ym)) qtCache.set(ym, await loadQt(env, ym)); return (qtCache.get(ym) || [])[+date.slice(8) - 1] || ""; };

  const items = [];
  for (const [s, m] of due) {
    const sub = { id: s.id, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth };
    if (m.qtDue) {
      const passage = await qtOn(m.qtDate);
      let body = passage ? `오늘 본문: ${passage}` : "말씀 앞에 나아갈 시간이에요.";
      // 일정 알림 시간과 겹치면 한 번에
      if (m.evDue) { const ev = await eventsOn(m.evDate); if (ev.length) body += `\n\n📅 오늘 일정\n${eventsBody(ev)}`; }
      items.push({ sub, msg: { title: `🙏 곧 QT 시간이에요 · ${evTime(s.qt)}`, body, url: "./?tab=qt", tag: "abide-qt", topic: "abide-qt" } });
    } else if (m.evDue) {
      const ev = await eventsOn(m.evDate);
      if (!ev.length) continue; // 일정 없는 날은 조용히
      items.push({ sub, msg: { title: `📅 오늘 일정 · ${dateLabel(m.evDate)}`, body: eventsBody(ev), url: "./?tab=events", tag: "abide-events", topic: "abide-events" } });
    }
  }
  if (env.DEBUG) console.log("messages", JSON.stringify(items.map(i => i.msg)));
  await deliver(env, items);
  return { subs: subs.length, sent: items.length };
}

async function deliver(env, items) {
  if (!items.length) return;
  const batches = [];
  for (let i = 0; i < items.length; i += BATCH) batches.push(items.slice(i, i + BATCH));
  const results = await Promise.all(batches.map((b, i) =>
    env.SENDER.get(env.SENDER.idFromName("sender-" + (i % 50))).send(b).catch(e => { console.log("batch error", String(e)); return { gone: [], failed: b.map(x => x.sub.id), ok: [] }; })));
  const gone = results.flatMap(r => r.gone), failed = results.flatMap(r => r.failed), ok = results.flatMap(r => r.ok);
  await store(env).report(gone, failed, ok);
  return { gone, failed, ok };
}

/* ---------- 앱이 부르는 주소 ---------- */
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get("origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = okOrigin ? { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400", "vary": "origin" } : {};
    if (req.method === "OPTIONS") return new Response(null, { status: okOrigin ? 204 : 403, headers: cors });
    if (req.method === "GET" && url.pathname === "/") return json({ ok: true, app: "abide-push", ready: !!env.VAPID_PRIVATE_KEY, subscribers: await store(env).count() });
    if (env.DEBUG && url.pathname === "/_tick") return json(await tick(env, Number(url.searchParams.get("t"))));
    if (req.method !== "POST") return json({ error: "not found" }, 404, cors);
    if (!okOrigin) return json({ error: "origin" }, 403, cors);
    let b; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400, cors); }
    const endpoint = b && (b.subscription ? b.subscription.endpoint : b.endpoint);
    if (typeof endpoint !== "string" || endpoint.length > 1000 || !PUSH_HOSTS.test(endpoint)) return json({ error: "bad endpoint" }, 400, cors);
    const id = await idOf(endpoint);

    if (url.pathname === "/sub") {
      const k = b.subscription.keys || {};
      if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) return json({ error: "bad keys" }, 400, cors);
      await store(env).upsert({ id, endpoint, p256dh: k.p256dh, auth: k.auth, tz: validTz(String(b.tz || "Asia/Seoul")),
        ev: b.ev !== false, ev_time: hhmm(b.evTime) ? b.evTime : "07:00", qt: hhmm(b.qt) ? b.qt : "" });
      return json({ ok: true }, 200, cors);
    }
    if (url.pathname === "/unsub") { await store(env).remove(id); return json({ ok: true }, 200, cors); }
    if (url.pathname === "/test") {
      const s = await store(env).get(id);
      if (!s) return json({ error: "not subscribed" }, 404, cors);
      const lines = [s.ev ? `📅 일정 있는 날 ${evTime(s.ev_time)}에 오늘 일정을 알려 드려요` : "", s.qt ? `🙏 QT ${evTime(s.qt)} 되기 ${QT_BEFORE}분 전에 알려 드려요` : ""].filter(Boolean);
      const r = await deliver(env, [{ sub: { id, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, msg: { title: "🔔 Abide 알림이 잘 와요", body: lines.join("\n") || "알림 설정을 확인해 주세요.", url: "./", tag: "abide-test" } }]);
      return json({ ok: r.ok.length === 1 }, 200, cors);
    }
    return json({ error: "not found" }, 404, cors);
  },
  async scheduled(controller, env, ctx) {
    const t = Math.round(controller.scheduledTime / 60000) * 60000;
    ctx.waitUntil(tick(env, t).then(r => console.log("tick", JSON.stringify(r))));
  }
};

export { tick, dueFor, localParts, deliver };
