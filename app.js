/* =========================================================
   Abide 웹앱 · 원래 Claude 아티팩트를 옮긴 버전
   ========================================================= */
const CONFIG = window.ABIDE_CONFIG || {};

const memoKey = (b, c, vs) => b + ":" + c + ":" + vs.join(",");
let COURSES = DEFAULT_COURSES, COURSE_KEYS;
function applyCourses() {
  COURSES = (REMOTE.courses && REMOTE.courses.length) ? REMOTE.courses : DEFAULT_COURSES;
  COURSE_KEYS = new Set(COURSES.flatMap(co => co.groups.flatMap(g => g.items.map(it => memoKey(it[1], it[2], it[3])))));
}
/* ---------- 서버(공유 저장소): 관리자가 고친 내용 ---------- */
let DB = null, AUTH = null, UID = null, USER_EMAIL = null, IS_ADMIN = false, CLOUD = "connecting";
const REMOTE = { qt: {}, courses: null, notes: {}, notice: "", events: [] };
applyCourses();
function topicOf(k) { for (const co of COURSES) for (const g of co.groups) for (let i = 0; i < g.items.length; i++) { const it = g.items[i]; if (memoKey(it[1], it[2], it[3]) === k) return (g.code ? g.code + "-" + (i + 1) + " " : co.id === "c5" || co.id === "c8" ? (i + 1) + ". " : "") + it[0]; } return null; }

// "이사야13장", "마2:1-12", "요한복음 3:16" → {b, c, v1, v2}
function parsePassage(str) {
  const t = String(str).replace(/\s+/g, "");
  const m = t.match(/^(.+?)(\d+)(?:장|편)?(?::(\d+)(?:[-~](\d+))?)?(?:절)?$/);
  if (!m) return null;
  let name = m[1], b = -1;
  b = BOOKS.findIndex(x => x.ko === name);
  if (b < 0) b = ABBR.indexOf(name);
  if (b < 0) b = BOOKS.findIndex(x => x.ko.startsWith(name));
  if (b < 0) return null;
  const c = +m[2]; if (c < 1 || c > BOOKS[b].n) return null;
  return { b, c, v1: m[3] ? +m[3] : null, v2: m[4] ? +m[4] : (m[3] ? +m[3] : null) };
}
function passageName(p) { return BOOKS[p.b].ko + " " + p.c + (p.b === 18 ? "편" : "장") + (p.v1 ? " " + p.v1 + (p.v2 !== p.v1 ? "-" + p.v2 : "") + "절" : ""); }
function qtPlan(ym) { return REMOTE.qt[ym] || (S.qtPlan && S.qtPlan[ym]) || QT_DEFAULT[ym] || null; }
function qtFor(iso) { const plan = qtPlan(iso.slice(0, 7)); return plan ? plan[+iso.slice(8) - 1] || null : null; }
function qtStepCount(iso) { const st = (S.qtSteps || {})[iso] || {}; return QT_STEPS.filter(x => st[x[0]]).length; }
function qtReminder() {
  const t = today(); if (S.qtDone[t] || !qtFor(t)) return "";
  const hr = new Date().getHours(), at = S.qtRemind == null ? 20 : S.qtRemind, late = hr >= at, n = qtStepCount(t);
  return `<div class="card" role="alert" style="display:flex;gap:10px;align-items:center;justify-content:space-between;${late ? "border-color:var(--bad);background:color-mix(in srgb, var(--bad) 8%, var(--surface))" : ""}">
    <div><b style="color:${late ? "var(--bad)" : "var(--accent)"}">${late ? "🔔 오늘 QT를 아직 안 했어요" : "오늘의 QT가 기다리고 있어요"}</b><br><span class="hint">${esc(qtFor(t))}${n ? ` · ${n}/${QT_STEPS.length} 진행 중` : ""}</span></div>
    ${S.tab === "qt" ? "" : `<button class="btn primary" data-gotoqt="1" style="white-space:nowrap">QT 하기</button>`}</div>`;
}
function qtStreak() { let n = 0, d = today(); if (!S.qtDone[d]) d = addDays(d, -1); while (S.qtDone[d]) { n++; d = addDays(d, -1); } return n; }
// 붙여넣은 표 → 날짜별 본문. "1일 일 이사야13장" / "26 마2:1-12" / "2026-12-05 이사야47장"
function parsePlanText(text, ym) {
  const [y, mo] = ym.split("-").map(Number), days = new Date(y, mo, 0).getDate();
  const out = Array(days).fill(null), bad = [];
  text.split(/\n/).map(l => l.trim()).filter(Boolean).forEach(line => {
    const m = line.match(/^(?:\d{4}-\d{1,2}-)?(\d{1,2})\s*일?[\s.)]*(?:[월화수목금토일](?:요일)?\s+)?(.+)$/);
    const p = m && parsePassage(m[2]);
    if (!m || !p || +m[1] < 1 || +m[1] > days) { bad.push(line); return; }
    out[+m[1] - 1] = passageName(p);
  });
  return { out, bad };
}

/* =========================================================
   2. 저장 (이 기기의 브라우저)
   ========================================================= */
const KEY = "malsseum-v3";
let S = { tab: "qt", pos: { b: 18, c: 23 }, langs: { ko: true, en: true, my: true }, big: false,
          read: {}, memo: {}, quiz: {}, streak: 0, lastQuiz: null, qtDone: {}, qtNote: {}, qtPlan: {} };
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s) S = Object.assign(S, s); } catch (e) {}
function save() { S.updatedAt = Date.now(); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} scheduleSync(); }
// 홈 화면 앱은 저장 공간을 오래 지켜 달라고 브라우저에 부탁해요
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

let syncTimer = null, syncing = Promise.resolve(), lastSynced = "";
function scheduleSync() {
  if (!DB || !UID) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const json = JSON.stringify(S); if (json === lastSynced) return;
    syncing = syncing.then(() => DB.doc("data/users/" + UID + "/state").set({ json, updatedAt: S.updatedAt }).then(() => { lastSynced = json; })).catch(() => {});
  }, 2000);
}

/* =========================================================
   3. 도우미
   ========================================================= */
let BOOKS = [];
const cache = {};
async function loadBook(b) {
  if (cache[b]) return cache[b];
  const res = await fetch("data/bk/" + b + ".json");
  if (!res.ok) throw new Error("책 데이터 없음 " + b + " (" + res.status + ")");
  cache[b] = await res.json();
  return cache[b];
}
async function getCh(b, c) { return (await loadBook(b)).c[c - 1]; }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function today() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function addDays(iso, n) { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function refName(b, c, v) { return BOOKS[b].ko + " " + c + (BOOKS[b].i === 18 ? "편" : "장") + (v ? " " + v + "절" : ""); }
function shortRef(b, c, v) { return BOOKS[b].ko + " " + c + ":" + v; }
function seeded(seed) { let x = seed % 2147483647; if (x <= 0) x += 2147483646; return () => (x = x * 16807 % 2147483647) / 2147483647; }
function toast(msg) { const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 1600); }
const TOTAL_CH = 1189;
function readCount() { return Object.keys(S.read).length; }

const INTERVALS = [1, 3, 7, 14, 30];
function memoStatus(k) {
  const m = S.memo[k];
  if (!m || !m.next) return { kind: "new", label: "시작 전" };
  if (m.next <= today()) return { kind: "due", label: "오늘 복습" };
  if (m.level >= INTERVALS.length) return { kind: "ok", label: "암송 완료" };
  return { kind: "ok", label: m.next.slice(5).replace("-", "/") + " 복습" };
}
function dueCount() { return Object.keys(S.memo).filter(k => memoStatus(k).kind === "due").length; }
function parseKey(k) { const [b, c, vs] = k.split(":"); return { b: +b, c: +c, vs: vs.split(",").map(Number) }; }
function refOf(k) {
  const { b, c, vs } = parseKey(k);
  const cont = vs.every((v, i) => i === 0 || v === vs[i - 1] + 1);
  return BOOKS[b].ko + " " + c + ":" + (vs.length === 1 ? vs[0] : cont ? vs[0] + "-" + vs[vs.length - 1] : vs.join(","));
}
async function memoText(k) {
  const { b, c, vs } = parseKey(k);
  const rows = (await getCh(b, c)).filter(r => vs.includes(r[0]));
  const j = i => rows.map(r => r[i]).filter(Boolean).join(" ");
  return { ko: j(1), en: rows.every(r => r[2]) ? j(2) : "", my: rows.every(r => r[3]) ? j(3) : "" };
}

/* =========================================================
   4. 화면
   ========================================================= */
const view = document.getElementById("view");
let picker = null;           // null | "books" | 책번호(장 고르기)
let openVerse = null;
let memoSel = null, memoMode = "first", memoLang = "ko", revealed = {}, copyText = "", copyResult = null;
let quizPos = 0, quizPicked = null, quizScore = 0;

function summary() {
  const q = S.quiz[today()];
  return (REMOTE.notice ? `<div class="card" role="status" style="border-color:var(--gold);background:var(--gold-soft)"><b style="color:var(--gold)">📢 공지</b><p style="margin:4px 0 0;white-space:pre-wrap">${esc(REMOTE.notice)}</p></div>` : "") + installHint() + qtReminder() + todayEventBanner() + `<div class="summary">
    <div class="stat"><b>${S.qtDone[today()] ? "✓" : "—"}</b><span>오늘 QT</span></div>
    <div class="stat"><b>${Math.round(readCount() / TOTAL_CH * 1000) / 10}%</b><span>통독 진도</span></div>
    <div class="stat"><b>${dueCount()}</b><span>오늘 암송</span></div>
    <div class="stat"><b>${q && q.finished ? q.score + "/3" : "—"}</b><span>오늘의 퀴즈</span></div>
  </div>`;
}

/* 홈 화면에 추가 안내 (아이폰 사파리 · 안드로이드 크롬) */
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; rerender(); });
function isStandalone() { return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true; }
function installHint() {
  if (isStandalone() || S.hideInstall) return "";
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!ios && !installEvt) return "";
  return `<div class="card" style="display:flex;flex-direction:column;gap:8px;border-color:var(--fill)">
    <b>📲 Abide를 홈 화면에 설치하세요</b>
    ${ios ? `<p class="hint">사파리 아래쪽의 <b>공유 버튼(□↑)</b>을 누르고 <b>'홈 화면에 추가'</b>를 누르면 앱처럼 열려요.</p>`
      : `<button class="btn primary" data-install="1">홈 화면에 설치하기</button>`}
    <button class="chip" data-hideinstall="1" style="align-self:flex-start">다시 보지 않기</button></div>`;
}

async function renderRead() {
  if (picker === "books") {
    const sec = (title, from, to) => `<div class="card" style="display:flex;flex-direction:column;gap:10px"><h3>${title}</h3><div class="grid">${
      BOOKS.slice(from, to).map(b => {
        let done = 0; for (let c = 1; c <= b.n; c++) if (S.read[b.i + ":" + c]) done++;
        return `<button data-book="${b.i}" class="${done === b.n ? "done" : ""} ${b.i === S.pos.b ? "cur" : ""}">${b.ko}</button>`;
      }).join("")}</div></div>`;
    view.innerHTML = `<div class="navbar"><button class="where" data-close="1">닫기</button></div>` + sec("구약 39권", 0, 39) + sec("신약 27권", 39, 66);
    return;
  }
  if (typeof picker === "number") {
    const b = BOOKS[picker];
    let h = `<div class="navbar"><button class="arrow" data-open="books" aria-label="책 목록">‹</button><div class="where">${b.ko}</div></div>
      <div class="card" style="display:flex;flex-direction:column;gap:10px"><div class="hint" style="display:flex;flex-direction:column;gap:4px">${tri(INTRO[b.i], INTRO_EN[b.i], INTRO_MY[b.i], "div")}</div><div class="grid nums">`;
    for (let c = 1; c <= b.n; c++) h += `<button data-ch="${c}" class="${S.read[b.i + ":" + c] ? "done" : ""}">${c}</button>`;
    view.innerHTML = h + `</div><p class="note">초록색은 다 읽은 장이에요.</p></div>`;
    return;
  }
  const { b, c } = S.pos;
  const verses = await getCh(b, c);
  const rich = richFor(b, c);
  const L = S.langs;
  const isRead = !!S.read[b + ":" + c];
  let h = summary();
  h += `<div class="navbar">
      <button class="arrow" data-step="-1" aria-label="이전 장">‹</button>
      <button class="where" data-open="books">${refName(b, c)} ▾</button>
      <button class="arrow" data-step="1" aria-label="다음 장">›</button></div>`;
  h += `<div class="chips" role="group" aria-label="번역본">
      <button class="chip" data-lang="ko" aria-pressed="${L.ko}">한국어 · 개역한글</button>
      <button class="chip" data-lang="en" aria-pressed="${L.en}">English · WEB</button>
      <button class="chip" data-lang="my" aria-pressed="${L.my}">မြန်မာ · Judson</button></div>`;
  h += `<div class="card"><p class="hint" style="margin-bottom:4px">구절을 누르면 ${rich ? "쉬운 설명, " : ""}낱말 풀이, 말씀 물어보기와 암송·필사·복사 메뉴가 열려요.</p>`;
  for (const [n, ko, en, my] of verses) {
    const open = openVerse === n;
    const gl = Object.keys(GLOSS).filter(w => ko.includes(w));
    let koHtml = esc(ko);
    gl.forEach(w => { koHtml = koHtml.split(w).join(`<span class="mark">${w}</span>`); });
    h += `<div class="verse"><button class="verse-btn" data-verse="${n}" aria-expanded="${open}">
      <span class="vnum">${n}</span>
      ${L.ko ? `<span class="ko">${koHtml}</span>` : ""}
      ${L.en ? (en ? `<span class="en">${esc(en)}</span>` : `<span class="pending">English: 이 구절은 데이터가 비어 있어요</span>`) : ""}
      ${L.my ? (my ? `<span class="my" lang="my">${esc(my)}</span>` : `<span class="pending">မြန်မာ: 이 구절은 데이터가 비어 있어요</span>`) : ""}
    </button>`;
    if (open) {
      const k = b + ":" + c + ":" + n;
      h += `<div class="panel">
        ${rich && (rich.exp[n] || (rich.exp_en || {})[n] || (rich.exp_my || {})[n]) ? `<div style="display:flex;flex-direction:column;gap:6px"><span class="label">쉬운 설명</span>${tri(rich.exp[n], (rich.exp_en || {})[n], (rich.exp_my || {})[n], "div")}</div>` : ""}
        ${gl.length ? `<div><span class="label">어려운 낱말</span><div class="gloss">${gl.map(w => `<span><b>${w}</b> ${esc(GLOSS[w])}</span>`).join("")}</div></div>` : ""}
        <div class="mini">
          <button data-addmemo="${n}">${S.memo[k] ? "암송 목록에 있어요" : "암송에 추가"}</button>
          <button data-copyverse="${n}">필사하기</button>
          <button data-clip="${n}">구절 복사</button>
        </div>
        <button class="ask-btn" data-ask="${n}">💬 이 말씀 물어보기</button></div>`;
    }
    h += `</div>`;
  }
  h += `</div>`;
  if (rich && (rich.bg.length || (rich.bg_en || []).length || (rich.bg_my || []).length)) {
    const n = Math.max(rich.bg.length, (rich.bg_en || []).length, (rich.bg_my || []).length);
    h += `<div class="bg-card"><h2>${refName(b, c)}을 마치며 · 배경 이야기</h2>${Array.from({ length: n }, (_, i) => tri(rich.bg[i], (rich.bg_en || [])[i], (rich.bg_my || [])[i], "p")).join("")}</div>`;
  }
  h += `<div class="bg-card"><h2>${BOOKS[b].ko}은 어떤 책인가요?</h2>${tri(INTRO[b], INTRO_EN[b], INTRO_MY[b], "p")}
    ${rich ? "" : `<p class="note">이 장의 구절별 쉬운 설명은 아직 준비 중이에요. 지금은 시편 23편에만 들어 있어요.</p>`}</div>`;
  h += `<button class="btn" data-askch="1">💬 ${refName(b, c)}에 대해 물어보기</button>`;
  h += `<button class="btn ${isRead ? "" : "primary"}" data-markread="1">${isRead ? "✓ 다 읽은 장이에요 (취소하려면 누르세요)" : "이 장 다 읽었어요"}</button>`;
  h += `<p class="note">본문: 개역한글(1961, 저작권 만료) · World English Bible(퍼블릭 도메인) · Judson 1840(퍼블릭 도메인). 일부 구절은 번역본마다 절 나누기가 달라 비어 있을 수 있어요. 영어·미얀마어 설명은 AI 초안이라 검토가 필요해요.</p>`;
  view.innerHTML = h;
}

function practiceText(m) {
  const text = memoLang === "ko" ? m.ko : memoLang === "en" ? m.en : m.my;
  if (memoMode === "full") return esc(text);
  const words = text.split(/\s+/);
  return words.map((w, i) => {
    if (memoMode === "first") {
      if (memoLang === "my") return esc(w);
      const ch = [...w];
      return esc(ch[0]) + `<span style="color:var(--muted)">${ch.slice(1).map(x => /\p{L}/u.test(x) ? (memoLang === "ko" ? "○" : "_") : x).join("")}</span>`;
    }
    if (i % 3 === 1) { const id = "w" + i; return `<span class="blank ${revealed[id] ? "shown" : ""}" data-blank="${id}" role="button" tabindex="0">${esc(w)}</span>`; }
    return esc(w);
  }).join(" ");
}
function diffHtml(target, typed) {
  const t = [...target.replace(/\s+/g, "")], y = [...typed.replace(/\s+/g, "")];
  let ok = 0; const out = t.map((ch, i) => { const good = y[i] === ch; if (good) ok++; return `<span class="${good ? "ok" : "no"}">${esc(ch)}</span>`; });
  return { html: out.join(""), pct: t.length ? Math.round(ok / t.length * 100) : 0 };
}

let memoCourse = "c5", memoCur = null, cardEdit = false;
async function renderMemo() {
  let h = summary();
  if (memoSel == null) {
    h += `<div class="chips" role="group" aria-label="암송 과정">${COURSES.map(co => `<button class="chip" data-course="${co.id}" aria-pressed="${memoCourse === co.id}">${co.name}</button>`).join("")}
      <button class="chip" data-course="own" aria-pressed="${memoCourse === "own"}">내 구절</button></div>`;
    if (memoCourse === "own") {
      const own = Object.keys(S.memo).filter(k => !COURSE_KEYS.has(k));
      h += `<div class="card"><h2>내가 추가한 구절</h2><p class="hint" style="margin:4px 0 6px">읽기 화면에서 구절을 누르고 '암송에 추가'를 누르면 여기에 모여요.</p>`;
      if (!own.length) h += `<p class="hint">아직 없어요.</p>`;
      own.forEach(k => { const st = memoStatus(k); h += `<div class="row"><button class="linkish" data-pick="${k}"><span class="vnum">${refOf(k)}</span></button><span class="pill ${st.kind}">${st.label}</span></div>`; });
      h += `</div>`;
    } else {
      const co = COURSES.find(x => x.id === memoCourse) || COURSES[0];
      const all = co.groups.flatMap(g => g.items), done = all.filter(it => (S.memo[memoKey(it[1], it[2], it[3])] || {}).level >= 1).length;
      h += `<div class="card" style="display:flex;flex-direction:column;gap:8px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><h2>${co.name}</h2><span class="vnum">${done} / ${all.length} 암송</span></div>
        <div class="progress"><i style="width:${all.length ? done / all.length * 100 : 0}%"></i></div><p class="hint">${co.desc}</p>`;
      co.groups.forEach(g => {
        if (g.title) h += `<h3 style="margin-top:8px">${g.title}</h3>`;
        g.items.forEach((it, i) => {
          const k = memoKey(it[1], it[2], it[3]), st = memoStatus(k);
          h += `<div class="row"><button class="linkish" data-pick="${k}"><span style="font-weight:700">${g.code ? g.code + "-" + (i + 1) : i + 1 + "."} ${esc(it[0])}</span><br><span class="vnum">${refOf(k)}</span></button><span class="pill ${st.kind}">${st.label}</span></div>`;
        });
      });
      h += `</div>`;
    }
    view.innerHTML = h; return;
  }
  if (!memoCur || memoCur.k !== memoSel) memoCur = Object.assign({ k: memoSel }, await memoText(memoSel));
  S.card = S.card || {};
  const m = Object.assign({}, memoCur, S.card[memoSel] ? { ko: S.card[memoSel] } : {}), topic = topicOf(memoSel);
  if (memoLang === "en" && !m.en) memoLang = "ko";
  if (memoLang === "my" && !m.my) memoLang = "ko";
  h += `<div class="card" style="display:flex;flex-direction:column;gap:12px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><div>${topic ? `<div style="font-weight:700">${esc(topic)}</div>` : ""}<h2 style="color:var(--gold)">${refOf(memoSel)}</h2></div><button class="chip" data-back="1">목록으로</button></div>
    <p class="hint">주제 → 장절 → 본문 → 장절 순서로 소리 내어 외워보세요.</p>
    ${cardEdit ? `<label class="hint" for="cardText">갖고 계신 암송 카드의 한국어 본문을 그대로 붙여넣으세요. 이 구절은 앞으로 이 본문으로 외워요.</label>
      <textarea id="cardText">${esc(S.card[memoSel] || memoCur.ko)}</textarea>
      <div class="btn-row"><button class="btn" data-cardcancel="1">취소</button><button class="btn primary" data-cardsave="1">저장</button></div>`
    : `<p class="note">한국어 본문: ${S.card[memoSel] ? "내 카드 본문" : "개역한글"} · <button class="chip" data-cardedit="1" style="padding:2px 10px;font-size:12px">카드 본문으로 바꾸기</button>${S.card[memoSel] ? ` <button class="chip" data-cardreset="1" style="padding:2px 10px;font-size:12px">개역한글로 되돌리기</button>` : ""}</p>`}
    <div class="chips" role="group" aria-label="언어">
      <button class="chip" data-mlang="ko" aria-pressed="${memoLang === "ko"}">한국어</button>
      ${m.en ? `<button class="chip" data-mlang="en" aria-pressed="${memoLang === "en"}">English</button>` : ""}
      ${m.my ? `<button class="chip" data-mlang="my" aria-pressed="${memoLang === "my"}">မြန်မာ</button>` : ""}</div>
    <div class="chips" role="group" aria-label="연습 방법">
      <button class="chip" data-mode="full" aria-pressed="${memoMode === "full"}">전체 보기</button>
      <button class="chip" data-mode="first" aria-pressed="${memoMode === "first"}">첫 글자만</button>
      <button class="chip" data-mode="blank" aria-pressed="${memoMode === "blank"}">빈칸</button>
      <button class="chip" data-mode="write" aria-pressed="${memoMode === "write"}">안 보고 쓰기</button></div>`;
  if (memoMode === "write") {
    h += `<label class="hint" for="typed">기억나는 대로 써보세요. 띄어쓰기는 채점하지 않아요.</label>
      <textarea id="typed">${esc(copyText)}</textarea><button class="btn" data-check="1">채점하기</button>
      ${copyResult ? `<div class="diff practice ${memoLang === "en" ? "lat" : memoLang === "my" ? "mm" : ""}">${copyResult.html}</div><p class="hint">일치율 ${copyResult.pct}%</p>` : ""}`;
  } else {
    h += `<div class="practice ${memoLang === "en" ? "lat" : memoLang === "my" ? "mm" : ""}">${practiceText(m)}</div>
      ${memoMode === "blank" ? `<p class="hint">빈칸을 누르면 답이 보여요.</p>` : ""}`;
  }
  h += `<div class="btn-row"><button class="btn warn" data-grade="0">아직 헷갈려요</button><button class="btn primary" data-grade="1">외웠어요</button></div>
    ${S.memo[memoSel] ? `<button class="chip" data-remove="1" style="align-self:flex-start">기록 지우기</button>` : ""}</div>`;
  view.innerHTML = h;
}

/* 필사 화면 (읽기에서 '필사하기') */
let copyTarget = null;
function renderCopy() {
  const { b, c, v, ko } = copyTarget;
  view.innerHTML = summary() + `<div class="card" style="display:flex;flex-direction:column;gap:12px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2>필사 · ${shortRef(b, c, v)}</h2><button class="chip" data-endcopy="1">읽기로 돌아가기</button></div>
    <div class="practice">${esc(ko)}</div>
    <label class="hint" for="typed">위 말씀을 천천히 따라 써보세요.</label>
    <textarea id="typed">${esc(copyText)}</textarea>
    <button class="btn primary" data-check="1">다 썼어요</button>
    ${copyResult ? `<div class="diff practice">${copyResult.html}</div><p class="hint">일치율 ${copyResult.pct}%${copyResult.pct === 100 ? " · 정확하게 쓰셨어요" : ""}</p>` : ""}</div>`;
}

/* 오늘의 퀴즈: 읽은 장(없으면 추천 구절)에서 빈칸 문제 3개 */
async function buildQuiz() {
  const r = seeded(Number(today().replace(/-/g, "")));
  const pool = Object.keys(S.read).map(k => k.split(":").map(Number));
  const src = pool.length ? pool : COURSES.flatMap(co => co.groups.flatMap(g => g.items.map(it => [it[1], it[2]])));
  const qs = [];
  // 읽은 장에 손으로 만든 문제가 있으면 하나 넣기
  const richRead = src.filter(([b, c]) => (richFor(b, c) || {}).quiz);
  if (richRead.length) { const [b, c] = richRead[Math.floor(r() * richRead.length)]; const rq = richFor(b, c).quiz; qs.push(Object.assign({ ref: refName(b, c) }, rq[Math.floor(r() * rq.length)])); }
  let guard = 0;
  while (qs.length < 3 && guard++ < 40) {
    const [b, c] = src[Math.floor(r() * src.length)];
    const vs = await getCh(b, c);
    const [n, ko] = vs[Math.floor(r() * vs.length)];
    const clean = w => w.replace(/[.,;:!?'"“”‘’()]/g, "");
    const toks = ko.split(/\s+/);
    const okIdx = toks.map((w, i) => i).filter(i => { const w = clean(toks[i]); return w === toks[i] && w.length >= 2 && w.length <= 6 && !/^(다윗의|그가|내가|너희|그들|이르되|가라사대)$/.test(w); });
    if (!okIdx.length) continue;
    const ai = okIdx[Math.floor(r() * okIdx.length)], ans = toks[ai];
    const others = [...new Set(vs.flatMap(x => x[1].split(/\s+/).map(clean)))].filter(w => w !== ans && w.length >= 2 && Math.abs(w.length - ans.length) <= 1 && !ko.includes(w));
    if (others.length < 3) continue;
    const opts = [ans]; while (opts.length < 4) { const o = others[Math.floor(r() * others.length)]; if (!opts.includes(o)) opts.push(o); }
    opts.sort(() => r() - 0.5);
    qs.push({ ref: shortRef(b, c, n), q: "빈칸에 들어갈 말은?", verse: toks.map((w, i) => i === ai ? "＿＿＿" : w).join(" "), o: opts, a: opts.indexOf(ans), why: ko });
  }
  return qs;
}

async function renderQuiz() {
  const d = today();
  if (!S.quiz[d] || !S.quiz[d].qs) { view.innerHTML = summary() + `<div class="loading">오늘의 문제를 만드는 중…</div>`; S.quiz[d] = Object.assign(S.quiz[d] || {}, { qs: await buildQuiz() }); save(); }
  const T = S.quiz[d];
  let h = summary();
  if (T.finished) {
    h += `<div class="card" style="display:flex;flex-direction:column;gap:8px"><h2>오늘의 퀴즈 완료</h2><p style="margin:0">3문제 중 <b>${T.score}</b>문제를 맞혔어요.</p>
      <p class="hint">내일은 새 문제가 나와요. ${Object.keys(S.read).length ? "다 읽은 장에서 문제가 나와요." : "읽기에서 '이 장 다 읽었어요'를 누르면 그 장에서 문제가 나와요."} 연속 ${S.streak}일째예요.</p>
      <button class="btn" data-retry="1">다시 풀어보기</button></div>`;
    view.innerHTML = h; return;
  }
  const it = T.qs[quizPos];
  h += `<div class="card" style="display:flex;flex-direction:column;gap:12px">
    <div class="progress" aria-label="진행"><i style="width:${quizPos / 3 * 100}%"></i></div>
    <span class="vnum">${quizPos + 1} / 3 · ${esc(it.ref)}</span>
    <h2>${esc(it.q)}</h2>
    ${it.verse ? `<div class="ko">${esc(it.verse)}</div>` : ""}
    <div class="opts">${it.o.map((o, i) => {
      let cls = ""; if (quizPicked != null) { if (i === it.a) cls = "right"; else if (i === quizPicked) cls = "wrong"; }
      return `<button class="opt ${cls}" data-opt="${i}" ${quizPicked != null ? "disabled" : ""}>${esc(o)}</button>`;
    }).join("")}</div>
    ${quizPicked != null ? `<div class="panel feedback"><span class="label">${quizPicked === it.a ? "정답이에요" : "아쉬워요"}</span>${esc(it.why)}</div>
      <button class="btn primary" data-next="1">${quizPos < 2 ? "다음 문제" : "결과 보기"}</button>` : ""}</div>`;
  view.innerHTML = h;
}

let qtMonth = null, qtSel = null, qtUpload = false, qtPreview = null;
async function renderQT() {
  const t = today();
  if (!qtMonth) qtMonth = t.slice(0, 7);
  if (!qtSel) qtSel = t;
  let h = summary();
  if (qtUpload) {
    h += `<div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div class="qt-head"><h2>QT 일정 올리기</h2><button class="chip" data-qtclose="1">닫기</button></div>
      <p class="hint">달을 고르고, 일정표를 한 줄에 하루씩 붙여넣으세요. 예) <b>1일 일 이사야13장</b>, <b>26 마2:1-12</b></p>
      <label class="hint" for="qtYm">달</label><input type="month" id="qtYm" value="${qtPreview ? qtPreview.ym : addDays(t, 20).slice(0, 7)}">
      <textarea id="qtText" placeholder="1일 화 이사야43장&#10;2일 수 이사야44장">${esc(qtPreview ? qtPreview.text : "")}</textarea>
      <button class="btn" data-qtparse="1">미리보기</button>`;
    if (qtPreview) {
      const filled = qtPreview.out.filter(Boolean).length;
      h += `<p class="hint">${qtPreview.ym.replace("-", "년 ")}월 · ${qtPreview.out.length}일 중 <b>${filled}일</b> 인식했어요.</p>`;
      if (qtPreview.bad.length) h += `<p class="note" style="color:var(--bad)">못 읽은 줄: ${qtPreview.bad.map(esc).join(" / ")}</p>`;
      h += `<div style="max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:6px 10px">${qtPreview.out.map((p, i) => `<div class="hint">${i + 1}일 · ${p ? esc(p) : `<span style="color:var(--bad)">비어 있음</span>`}</div>`).join("")}</div>
        <button class="btn primary" data-qtsave="1">이 일정으로 저장</button>`;
    }
    h += `<p class="note">${DB && IS_ADMIN ? "저장하면 모든 사용자에게 바로 반영돼요." : "서버에 연결되지 않아 이 기기에만 저장돼요."}</p></div>`;
    view.innerHTML = h; return;
  }
  // 선택한 날의 본문
  const raw = qtFor(qtSel), p = raw && parsePassage(raw);
  const [sy, sm, sd] = qtSel.split("-").map(Number);
  const dname = "일월화수목금토"[new Date(sy, sm - 1, sd).getDay()];
  const isToday = qtSel === t, done = !!S.qtDone[qtSel];
  h += `<div class="card" style="display:flex;flex-direction:column;gap:10px">
    <div class="qt-head"><span class="vnum">${sm}월 ${sd}일 (${dname})${isToday ? " · 오늘" : ""}</span>${isToday ? "" : `<button class="chip" data-qttoday="1">오늘로</button>`}</div>`;
  if (!p) {
    h += `<h2>${raw ? esc(raw) + " (본문을 찾지 못했어요)" : "이 날의 QT 본문이 아직 없어요"}</h2><p class="hint">아래 'QT 일정 올리기'로 이번 달 일정을 넣어주세요.</p></div>`;
  } else {
    const L = S.langs;
    const rows = (await getCh(p.b, p.c)).filter(r => !p.v1 || (r[0] >= p.v1 && r[0] <= p.v2));
    h += `<h2 style="font-size:20px">${passageName(p)}</h2>
      <div class="chips" role="group" aria-label="번역본">
        <button class="chip" data-lang="ko" aria-pressed="${L.ko}">한국어</button>
        <button class="chip" data-lang="en" aria-pressed="${L.en}">English</button>
        <button class="chip" data-lang="my" aria-pressed="${L.my}">မြန်မာ</button></div>
      <div>${rows.map(([n, ko, en, my]) => `<div class="verse"><span class="vnum">${n}</span>
        ${L.ko ? `<div class="ko">${esc(ko)}</div>` : ""}${L.en && en ? `<div class="en">${esc(en)}</div>` : ""}${L.my && my ? `<div class="my" lang="my">${esc(my)}</div>` : ""}</div>`).join("")}</div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="qt-head"><h3>QT 체크리스트</h3><span class="vnum">${qtStepCount(qtSel)} / ${QT_STEPS.length}</span></div>
        ${QT_STEPS.map(([id, label, sub]) => { const on = !!((S.qtSteps || {})[qtSel] || {})[id];
          return `<button class="opt" data-qtstep="${id}" aria-pressed="${on}" style="display:flex;gap:12px;align-items:center;${on ? "border-color:var(--accent);background:var(--accent-soft)" : ""}">
            <span style="width:26px;height:26px;border-radius:7px;border:2px solid var(--accent);display:grid;place-items:center;flex:none;${on ? "background:var(--fill);color:var(--on-fill);border-color:var(--fill)" : "color:transparent"}">✓</span>
            <span><b>${label}</b><br><span class="hint">${sub}</span></span></button>`; }).join("")}
      </div>
      <label class="hint" for="qtNote">붙잡은 말씀과 적용 (선택)</label>
      <textarea id="qtNote" style="min-height:80px;font-family:var(--font-body);font-size:16px" placeholder="예) 26:3 심지가 견고한 자를 평강하고 평강하도록 지키시리니 — 걱정될 때 이 말씀으로 기도하기">${esc(S.qtNote[qtSel] || "")}</textarea>
      ${done ? `<div class="panel" style="text-align:center"><b style="color:var(--accent);font-size:17px">✓ ${isToday ? "오늘" : sm + "월 " + sd + "일"} QT 완료!</b><br><span class="hint">연속 ${qtStreak()}일째예요</span></div>`
        : `<button class="btn primary big-check" data-qtall="1">전부 했어요 · QT 완료</button>`}
      </div>`;
  }
  // 달력
  const [y, mo] = qtMonth.split("-").map(Number), days = new Date(y, mo, 0).getDate(), first = new Date(y, mo - 1, 1).getDay();
  let doneN = 0, dueN = 0;
  let cal = "일월화수목금토".split("").map(x => `<div class="dow">${x}</div>`).join("") + "<div></div>".repeat(first);
  for (let d = 1; d <= days; d++) {
    const iso = qtMonth + "-" + String(d).padStart(2, "0"), ps = qtFor(iso), ok = !!S.qtDone[iso];
    const past = iso <= t;
    if (ps && past) { dueN++; if (ok) doneN++; }
    const short = ps ? ps.replace(/^(\S+)\s/, (m0, nm) => (ABBR[BOOKS.findIndex(x => x.ko === nm)] || nm) + " ").replace(/절$/, "") : "";
    cal += `<button data-qtday="${iso}" class="${ok ? "done" : ""} ${ps && past && !ok && iso < t ? "miss" : ""} ${iso === t ? "today" : ""} ${iso === qtSel ? "sel" : ""}" aria-label="${mo}월 ${d}일 ${ps || ""} ${ok ? "완료" : ""}">
      <span>${d}</span>${ok ? `<span class="mark-ok">✓</span>` : qtStepCount(iso) ? `<span class="mark-ok" style="opacity:.6">${qtStepCount(iso)}/${QT_STEPS.length}</span>` : ps && past && iso < t ? `<span class="mark-no">·</span>` : ""}<small>${esc(short)}</small></button>`;
  }
  h += `<div class="card" style="display:flex;flex-direction:column;gap:10px">
    <div class="qt-head"><button class="arrow chip" data-qtmon="-1" aria-label="이전 달">‹</button><h2>${y}년 ${mo}월 QT</h2><button class="arrow chip" data-qtmon="1" aria-label="다음 달">›</button></div>
    <p class="hint">${qtPlan(qtMonth) ? `오늘까지 ${dueN}일 중 <b>${doneN}일</b> 했어요 · 연속 ${qtStreak()}일` : "이 달은 아직 QT 일정이 없어요."}</p>
    <div class="cal">${cal}</div>
    <p class="note">초록 ✓ 한 날 · 빨간 테두리 놓친 날 · 날짜를 누르면 그날 본문이 나와요.</p></div>
    <div class="card" style="display:flex;flex-direction:column;gap:8px"><h3>QT 알림</h3>
      <p class="hint">이 시간이 지나도 오늘 QT를 안 했으면 모든 화면 맨 위에 빨간 알림이 떠요.</p>
      <div class="chips">${[6, 7, 9, 12, 18, 20, 21, 22].map(hh => `<button class="chip" data-remind="${hh}" aria-pressed="${(S.qtRemind == null ? 20 : S.qtRemind) === hh}">${hh < 12 ? "오전 " + hh : hh === 12 ? "오후 12" : "오후 " + (hh - 12)}시</button>`).join("")}</div></div>
    ${pushCard()}
    ${IS_ADMIN || (LOCAL_ADMIN && CLOUD !== "on") ? `<button class="btn" data-qtupload="1">QT 일정 올리기 (관리자)</button>` : ""}`;
  view.innerHTML = h;
}

// 선택한 언어(한국어/영어/미얀마어)로 설명 보여주기
function tri(ko, en, my, tag) {
  const L = S.langs, out = [];
  if (L.ko && ko) out.push(`<${tag}>${esc(ko)}</${tag}>`);
  if (L.en && en) out.push(`<${tag} lang="en" style="opacity:.9">${esc(en)}</${tag}>`);
  if (L.my && my) out.push(`<${tag} lang="my" class="my-t">${esc(my)}</${tag}>`);
  if (!out.length && ko) out.push(`<${tag}>${esc(ko)}</${tag}>`);
  return out.join("");
}
/* ---------- 선교회 일정 ---------- */
const DOW = "일월화수목금토";
function cleanEvent(id, d) {
  const ok = s => typeof s === "string";
  if (!d || !ok(d.title) || !/^\d{4}-\d{2}-\d{2}$/.test(d.date || "")) return null;
  return { id, title: d.title.slice(0, 80), kind: EV_KINDS.includes(d.kind) ? d.kind : "기타", date: d.date, time: ok(d.time) ? d.time.slice(0, 5) : "",
    place: ok(d.place) ? d.place.slice(0, 80) : "", note: ok(d.note) ? d.note.slice(0, 500) : "", weekly: !!d.weekly, until: /^\d{4}-\d{2}-\d{2}$/.test(d.until || "") ? d.until : "" };
}
function allEvents() { return CLOUD === "on" ? REMOTE.events : (S.localEvents || []); }
// 반복 일정을 펼쳐서 from~to 사이 날짜별로
function occurrences(from, to) {
  const out = [];
  for (const e of allEvents()) {
    if (!e.weekly) { if (e.date >= from && e.date <= to) out.push(Object.assign({ on: e.date }, e)); continue; }
    let d = e.date;
    if (d < from) { const diff = Math.round((new Date(from + "T12:00:00") - new Date(d + "T12:00:00")) / 86400000); d = addDays(d, Math.ceil(diff / 7) * 7); }
    for (; d <= to && (!e.until || d <= e.until); d = addDays(d, 7)) out.push(Object.assign({ on: d }, e));
  }
  return out.sort((a, b) => (a.on + a.time).localeCompare(b.on + b.time));
}
function evDate(iso) { const [y, m, d] = iso.split("-").map(Number); return m + "월 " + d + "일 (" + DOW[new Date(y, m - 1, d).getDay()] + ")"; }
function evTime(t) { if (!t) return ""; const [h, m] = t.split(":").map(Number); return (h < 12 ? "오전 " : "오후 ") + (h % 12 || 12) + "시" + (m ? " " + m + "분" : ""); }
function todayEventBanner() {
  const t = today(), list = occurrences(t, addDays(t, 1));
  if (!list.length) return "";
  return `<div class="card" style="border-color:var(--fill);background:var(--accent-soft);display:flex;justify-content:space-between;gap:10px;align-items:center">
    <div><b>${list[0].on === t ? "오늘" : "내일"} 일정</b> · ${esc(list[0].title)}<br><span class="hint">${evTime(list[0].time)}${list[0].place ? " · " + esc(list[0].place) : ""}${list.length > 1 ? " 외 " + (list.length - 1) + "개" : ""}</span></div>
    ${S.tab === "events" ? "" : `<button class="chip" data-gotoev="1">보기</button>`}</div>`;
}
function renderEvents() {
  const t = today(), list = occurrences(t, addDays(t, 90));
  let h = summary();
  h += `<div class="card" style="display:flex;flex-direction:column;gap:4px"><h2>선교회 일정</h2><p class="hint">앞으로 3개월 동안의 모임과 행사예요. 관리자가 올리면 여기에 바로 나타나요.</p></div>`;
  h += pushCard();
  if (!list.length) h += `<div class="card"><p class="hint">예정된 일정이 아직 없어요.</p></div>`;
  let month = "";
  list.forEach(e => {
    const m = e.on.slice(0, 7);
    if (m !== month) { month = m; h += `<h3 style="margin:6px 4px 0">${+m.slice(5)}월</h3>`; }
    const isToday = e.on === t;
    h += `<div class="card" style="display:flex;gap:14px;align-items:flex-start;${isToday ? "border-color:var(--fill);box-shadow:0 0 0 2px var(--fill)" : ""}">
      <div style="text-align:center;min-width:46px"><div style="font-size:24px;font-weight:700;line-height:1.1;font-variant-numeric:tabular-nums">${+e.on.slice(8)}</div><div class="hint">${DOW[new Date(e.on + "T12:00:00").getDay()]}요일</div></div>
      <div style="flex:1;display:flex;flex-direction:column;gap:3px">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span class="pill" style="background:var(--accent-soft);color:var(--accent);font-weight:700">${esc(e.kind)}</span>${e.weekly ? `<span class="pill new">매주</span>` : ""}${isToday ? `<span class="pill due">오늘</span>` : ""}</div>
        <b style="font-size:17px">${esc(e.title)}</b>
        <span class="hint">${[evTime(e.time), e.place].filter(Boolean).map(esc).join(" · ")}</span>
        ${e.note ? `<p style="margin:2px 0 0;font-size:14px;white-space:pre-wrap">${esc(e.note)}</p>` : ""}
      </div></div>`;
  });
  h += feedbackCard();
  view.innerHTML = h;
}
/* ---------- 의견 보내기: 누구나 앱에 대한 의견을 보내고, 관리자 화면에서 읽어요 ---------- */
// 서버(Firestore)의 feedback 모음에 저장돼요. 보내는 건 누구나, 읽는 건 관리자만 할 수 있어요.
const FB_MAX = 2000, FB_WAIT = 60 * 1000;
let fbOpen = false, fbBusy = false, fbMsg = "", fbDraft = { text: "", name: "" };
let FEEDBACK = null, fbUnsub = null; // 관리자만 받아요
function feedbackCard() {
  if (CLOUD !== "on") return "";
  if (!fbOpen) return `<div class="card" style="display:flex;gap:12px;align-items:center"><div style="flex:1"><h3 style="margin:0">💌 의견 보내기</h3><p class="hint" style="margin:2px 0 0">앱을 쓰면서 좋았던 점, 불편한 점, 바라는 기능을 알려 주세요.</p></div><button class="btn primary" data-fbopen="1" style="white-space:nowrap">쓰기</button></div>`;
  const inp = 'style="font:inherit;font-size:16px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)"';
  return `<div class="card" id="fbCard" style="display:flex;flex-direction:column;gap:8px">
    <div class="qt-head"><h3 style="margin:0">💌 의견 보내기</h3><button class="chip" data-fbclose="1">닫기</button></div>
    <p class="hint">관리자만 읽어요. 답장이 필요하면 이름이나 연락처를 함께 적어 주세요.</p>
    <textarea id="fbText" maxlength="${FB_MAX}" placeholder="예) 암송 화면에서 글씨가 조금 더 컸으면 좋겠어요" style="font-family:var(--font-body);font-size:16px">${esc(fbDraft.text)}</textarea>
    <input id="fbName" maxlength="40" autocomplete="name" placeholder="이름 (적지 않아도 돼요)" value="${esc(fbDraft.name)}" ${inp}>
    ${fbMsg ? `<p class="note" style="color:var(--bad)">${esc(fbMsg)}</p>` : ""}
    <button class="btn primary" data-fbsend="1"${fbBusy ? " disabled" : ""}>${fbBusy ? "보내는 중…" : "보내기"}</button></div>`;
}
async function sendFeedback() {
  const t = document.getElementById("fbText"), n = document.getElementById("fbName");
  const text = (t ? t.value : "").trim().slice(0, FB_MAX), name = (n ? n.value : "").trim().slice(0, 40);
  if (!text) { fbMsg = "의견을 적어 주세요."; return; }
  if (!DB) { fbMsg = "서버에 연결되지 않았어요. 인터넷을 확인해 주세요."; return; }
  let last = 0; try { last = +localStorage.getItem("abide-fb-last") || 0; } catch (e) {}
  if (Date.now() - last < FB_WAIT) { fbMsg = "조금 전에 보내셨어요. 1분 뒤에 다시 보내 주세요."; return; }
  fbBusy = true; fbMsg = ""; render();
  const data = { text, name, tab: S.tab, createdAt: firebase.firestore.FieldValue.serverTimestamp() };
  const write = DB.collection("feedback").add(data).then(() => "ok", e => e);
  // 인터넷이 끊겨 있으면 휴대폰에 두었다가 연결되면 보내요
  const r = await Promise.race([write, new Promise(ok => setTimeout(() => ok("later"), 8000))]);
  fbBusy = false;
  if (r === "ok" || r === "later") {
    try { localStorage.setItem("abide-fb-last", String(Date.now())); } catch (e) {}
    fbOpen = false; fbDraft = { text: "", name: "" }; toast(r === "ok" ? "의견을 보냈어요. 고마워요!" : "인터넷이 연결되면 보내져요");
  } else fbMsg = r && r.code === "permission-denied" ? "지금은 보낼 수 없어요. 잠시 뒤 다시 시도해 주세요." : "보내지 못했어요. 잠시 뒤 다시 시도해 주세요. (" + ((r && r.code) || r) + ")";
}
function watchFeedback() {
  if (fbUnsub) { fbUnsub(); fbUnsub = null; }
  FEEDBACK = null;
  if (!DB || !IS_ADMIN) return;
  fbUnsub = DB.collection("feedback").orderBy("createdAt", "desc").limit(300).onSnapshot(snap => {
    FEEDBACK = snap.docs.map(d => { const v = d.data({ serverTimestamps: "estimate" }) || {}; return { id: d.id, text: String(v.text || ""), name: String(v.name || ""), at: v.createdAt && v.createdAt.toDate ? v.createdAt.toDate() : null }; });
    rerender();
  }, () => { FEEDBACK = "error"; rerender(); });
}
function fbWhen(d) { if (!d) return ""; return (d.getMonth() + 1) + "월 " + d.getDate() + "일 " + evTime(String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0")); }
function adminFeedbackHtml() {
  let h = `<div class="card" style="display:flex;flex-direction:column;gap:6px"><h3>사용자 의견</h3><p class="hint">일정 탭 맨 아래 "의견 보내기"로 들어온 의견이에요. 최근 것이 위에 있어요.</p></div>`;
  if (FEEDBACK === "error") return h + `<div class="card"><p class="note" style="color:var(--bad)">의견을 불러오지 못했어요. Firebase 보안 규칙에 feedback 부분이 들어갔는지 확인해 주세요.</p></div>`;
  if (!FEEDBACK) return h + `<div class="card"><p class="hint">불러오는 중…</p></div>`;
  if (!FEEDBACK.length) return h + `<div class="card"><p class="hint">아직 들어온 의견이 없어요.</p></div>`;
  return h + FEEDBACK.map(f => `<div class="card" style="display:flex;flex-direction:column;gap:6px">
    <div style="display:flex;gap:8px;align-items:center"><b style="flex:1">${esc(f.name || "이름 없음")}</b><span class="hint">${esc(fbWhen(f.at))}</span></div>
    <p style="margin:0;font-size:15px;white-space:pre-wrap;word-break:break-word">${esc(f.text)}</p>
    <button class="chip" data-fbdel="${esc(f.id)}" style="align-self:flex-end">삭제</button></div>`).join("");
}
/* ---------- 알림: 매일 아침 오늘 일정 · 내 QT 시간 10분 전 (웹 푸시) ---------- */
// 휴대폰의 알림 주소(구독)와 설정을 알림 서버(config.js의 push.endpoint)에 보내 두면,
// 서버가 5분마다 확인해서 시간이 되면 알림을 보내요. 설정은 기기마다 따로예요.
const PUSH_URL = ((CONFIG.push || {}).endpoint || "").replace(/\/+$/, "");
const PUSH_KEY = "abide-push";
let pushState = "unknown"; // unknown · unsupported · needinstall · off · on · denied · busy
let P = { ev: true, qt: "07:00", qtOn: true };
try { Object.assign(P, JSON.parse(localStorage.getItem(PUSH_KEY)) || {}); } catch (e) {}
function savePush() { try { localStorage.setItem(PUSH_KEY, JSON.stringify(P)); } catch (e) {} }
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function b64uToBytes(s) { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); }
async function checkPush() {
  if (!PUSH_URL || !CONFIG.push.vapidPublicKey || !("serviceWorker" in navigator)) { pushState = "unsupported"; return; }
  if (!("PushManager" in window) || !("Notification" in window)) { pushState = IS_IOS && !isStandalone() ? "needinstall" : "unsupported"; return; }
  if (Notification.permission === "denied") { pushState = "denied"; return; }
  try {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    pushState = sub && P.on ? "on" : "off";
    if (sub && P.on) pushSave(sub, true); // 서버의 설정을 최신으로 (조용히)
  } catch (e) { pushState = "off"; }
}
async function pushApi(path, body) {
  const r = await fetch(PUSH_URL + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(path + " " + r.status);
  return r.json();
}
function pushTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul"; } catch (e) { return "Asia/Seoul"; } }
async function pushSave(sub, quiet) {
  try {
    sub = sub || await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!sub) return false;
    await pushApi("/sub", { subscription: sub.toJSON(), tz: pushTz(), ev: !!P.ev, evTime: "07:00", qt: P.qtOn ? P.qt : "" });
    if (!quiet) toast("알림 설정을 저장했어요");
    return true;
  } catch (e) { if (!quiet) toast("저장하지 못했어요. 인터넷을 확인해 주세요."); return false; }
}
async function pushOn() {
  pushState = "busy"; rerender();
  try {
    if (await Notification.requestPermission() !== "granted") { pushState = Notification.permission === "denied" ? "denied" : "off"; rerender(); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(CONFIG.push.vapidPublicKey) });
    P.on = true; savePush();
    if (!(await pushSave(sub, true))) throw new Error("save");
    pushState = "on"; toast("알림을 켰어요");
  } catch (e) { P.on = false; savePush(); await checkPush(); toast("알림을 켜지 못했어요. 잠시 뒤 다시 해 주세요."); }
  rerender();
}
async function pushOff() {
  try {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (sub) { pushApi("/unsub", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
  } catch (e) {}
  P.on = false; savePush(); pushState = "off"; toast("알림을 껐어요"); rerender();
}
async function pushTest() {
  try { const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); await pushApi("/test", { endpoint: sub.endpoint }); toast("테스트 알림을 보냈어요"); }
  catch (e) { toast("보내지 못했어요. 알림을 껐다가 다시 켜 주세요."); }
}
let pushSaveTimer = null;
function pushChanged() { savePush(); if (pushState === "on") { clearTimeout(pushSaveTimer); pushSaveTimer = setTimeout(() => pushSave(), 600); } }
function pushCard() {
  if (pushState === "unknown" || pushState === "unsupported") return "";
  const head = `<h3>🔔 휴대폰 알림</h3>`;
  if (pushState === "needinstall") return `<div class="card" style="display:flex;flex-direction:column;gap:8px">${head}<p class="hint">아이폰은 <b>홈 화면에 추가한 Abide 앱</b>에서만 알림을 받을 수 있어요. 사파리 공유 버튼(□↑) → '홈 화면에 추가' 후, 홈 화면의 Abide에서 알림을 켜 주세요.</p></div>`;
  if (pushState === "denied") return `<div class="card" style="display:flex;flex-direction:column;gap:8px">${head}<p class="hint">알림이 막혀 있어요. 휴대폰 <b>설정 → 알림 → Abide</b>에서 '알림 허용'을 켠 뒤 앱을 다시 열어 주세요.</p></div>`;
  const on = pushState === "on";
  return `<div class="card" style="display:flex;flex-direction:column;gap:10px">${head}
    <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="pushEv" ${P.ev ? "checked" : ""} style="margin-top:4px"> <span>📅 일정 있는 날 <b>아침 7시</b>에 오늘 일정 알려 주기</span></label>
    <label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="pushQtOn" ${P.qtOn ? "checked" : ""} style="margin-top:4px"> <span>🙏 내 QT 시간 <b>10분 전</b>에 알려 주기</span></label>
    <div style="display:flex;gap:8px;align-items:center;padding-left:26px"><label class="hint" for="pushQt">내 QT 시간</label>
      <input type="time" id="pushQt" value="${P.qt}" ${P.qtOn ? "" : "disabled"} style="font:inherit;font-size:16px;padding:6px 8px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)"></div>
    ${on ? `<p class="hint">알림이 켜져 있어요. 바꾼 내용은 바로 저장돼요.</p>
      <div class="btn-row"><button class="btn" data-pushtest="1">테스트 알림 받기</button><button class="chip" data-pushoff="1">알림 끄기</button></div>`
      : `<button class="btn primary" data-pushon="1" ${pushState === "busy" ? "disabled" : ""}>${pushState === "busy" ? "켜는 중…" : "알림 켜기"}</button>`}</div>`;
}
let evEdit = null;
function adminEventsHtml() {
  const evs = allEvents().slice().sort((a, b) => a.date.localeCompare(b.date));
  const f = evEdit || { title: "", kind: "성경공부", date: today(), time: "14:00", place: "", note: "", weekly: false, until: "" };
  const inp = 'style="font:inherit;font-size:16px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink);width:100%"';
  return `<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3>${f.id ? "일정 고치기" : "새 일정"}</h3>
      <div class="chips" role="group" aria-label="종류">${EV_KINDS.map(k => `<button class="chip" data-evkind="${k}" aria-pressed="${f.kind === k}">${k}</button>`).join("")}</div>
      <label class="hint" for="evTitle">제목</label><input id="evTitle" ${inp} value="${esc(f.title)}" placeholder="예) 주일 성경공부 모임">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div><label class="hint" for="evDate">날짜</label><input type="date" id="evDate" ${inp} value="${f.date}"></div>
        <div><label class="hint" for="evTime">시간</label><input type="time" id="evTime" ${inp} value="${f.time}"></div></div>
      <label class="hint" for="evPlace">장소</label><input id="evPlace" ${inp} value="${esc(f.place)}" placeholder="예) 선교회 2층 모임방">
      <label class="hint" for="evNote">안내 (선택)</label><textarea id="evNote" style="min-height:70px;font-family:var(--font-body);font-size:16px">${esc(f.note)}</textarea>
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="evWeekly" ${f.weekly ? "checked" : ""}> 매주 같은 요일에 반복</label>
      <div><label class="hint" for="evUntil">반복 끝나는 날 (비우면 계속)</label><input type="date" id="evUntil" ${inp} value="${f.until}"></div>
      <div class="btn-row">${f.id ? `<button class="btn" data-evcancel="1">취소</button>` : ""}<button class="btn primary" data-evsave="1">${f.id ? "고친 내용 저장" : "일정 올리기"}</button></div></div>
    <div class="card" style="display:flex;flex-direction:column;gap:4px"><h3>올라간 일정 ${evs.length}개</h3>
      ${evs.length ? evs.map(e => `<div class="row"><div><b>${esc(e.title)}</b><br><span class="hint">${e.weekly ? "매주 " + DOW[new Date(e.date + "T12:00:00").getDay()] + "요일" + (e.until ? " ~" + e.until.slice(5).replace("-", "/") : "") : evDate(e.date)} ${evTime(e.time)}</span></div>
        <div class="chips"><button class="chip" data-evedit="${e.id}">고치기</button><button class="chip" data-evdel="${e.id}">삭제</button></div></div>`).join("") : `<p class="hint">아직 없어요.</p>`}</div>`;
}
function readEventForm() {
  const v = id => document.getElementById(id).value.trim();
  return { title: v("evTitle"), kind: (evEdit && evEdit.kind) || "성경공부", date: v("evDate"), time: v("evTime"), place: v("evPlace"), note: v("evNote"), weekly: document.getElementById("evWeekly").checked, until: v("evUntil") };
}

function richFor(b, c) { return REMOTE.notes[b + ":" + c] || RICH[b + ":" + c] || null; }
function cleanCourse(id, d) {
  const okRow = o => o && typeof o.t === "string" && Number.isInteger(o.b) && o.b >= 0 && o.b < 66 && Number.isInteger(o.c) && o.c >= 1 && o.c <= BOOKS[o.b].n && Array.isArray(o.v) && o.v.length && o.v.every(Number.isInteger);
  return { id, name: String(d.name || id), desc: String(d.desc || ""), order: Number(d.order) || 0,
    groups: (Array.isArray(d.groups) ? d.groups : []).map(g => ({ title: String(g.title || ""), code: String(g.code || ""), items: (Array.isArray(g.items) ? g.items : []).filter(okRow).map(o => [o.t, o.b, o.c, o.v]) })) };
}
function courseToDb(co, order) { return { name: co.name, desc: co.desc || "", order, groups: co.groups.map(g => ({ title: g.title || "", code: g.code || "", items: g.items.map(it => ({ t: it[0], b: it[1], c: it[2], v: it[3] })) })) }; }
let rerenderPending = false;
function rerender() {
  const a = document.activeElement;
  if (a && (a.tagName === "TEXTAREA" || a.tagName === "INPUT")) { rerenderPending = true; return; }
  render();
}
document.addEventListener("focusout", () => { if (rerenderPending) { rerenderPending = false; setTimeout(rerender, 50); } });

/* ---------- 서버 연결 (Firebase) ---------- */
// 서버 설정이 없을 때 주소 끝에 ?admin 을 붙이면 이 기기에서만 관리자 화면을 써 볼 수 있어요.
const LOCAL_ADMIN = /[?&]admin\b/.test(location.search);
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("load " + src)); document.head.appendChild(s); }); }
const FB_VER = "10.14.1";
async function initCloud() {
  if (!CONFIG.firebase) { CLOUD = "off"; showAdminBtn(); return; }
  const timer = setTimeout(() => { if (CLOUD === "connecting") { CLOUD = "off"; showAdminBtn(); rerender(); } }, 10000);
  try {
    await loadScript(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app-compat.js`);
    await Promise.all([loadScript(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-firestore-compat.js`), loadScript(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-auth-compat.js`)]);
    firebase.initializeApp(CONFIG.firebase);
    DB = firebase.firestore();
    try { await DB.enablePersistence({ synchronizeTabs: true }); } catch (e) {}
    AUTH = firebase.auth();
  } catch (e) { clearTimeout(timer); DB = null; CLOUD = "off"; showAdminBtn(); return; }
  CLOUD = "on"; clearTimeout(timer); showAdminBtn();
  const onErr = () => {};
  DB.collection("qt").onSnapshot(snap => { REMOTE.qt = {}; snap.docs.forEach(d => { const v = d.data(); if (v && Array.isArray(v.days)) REMOTE.qt[d.id] = v.days.map(x => typeof x === "string" ? x : null); }); rerender(); }, onErr);
  DB.collection("courses").onSnapshot(snap => { REMOTE.courses = snap.empty ? null : snap.docs.map(d => cleanCourse(d.id, d.data() || {})).sort((a, b) => a.order - b.order); applyCourses(); memoCur = null; rerender(); }, onErr);
  DB.collection("notes").onSnapshot(snap => { REMOTE.notes = {}; snap.docs.forEach(d => { const v = d.data() || {}; const [b, c] = d.id.split("-"); const obj = x => x && typeof x === "object" && !Array.isArray(x) ? x : {}, arr = x => Array.isArray(x) ? x.map(String) : [];
      REMOTE.notes[b + ":" + c] = { exp: obj(v.exp), exp_en: obj(v.exp_en), exp_my: obj(v.exp_my), bg: arr(v.bg), bg_en: arr(v.bg_en), bg_my: arr(v.bg_my), quiz: Array.isArray(v.quiz) ? v.quiz : null }; }); rerender(); }, onErr);
  DB.collection("events").onSnapshot(snap => { REMOTE.events = snap.docs.map(d => cleanEvent(d.id, d.data())).filter(Boolean); rerender(); }, onErr);
  DB.doc("app/notice").onSnapshot(s => { REMOTE.notice = s.exists ? String((s.data() || {}).text || "") : ""; rerender(); }, onErr);
  AUTH.getRedirectResult().catch(e => { adminMsg = "로그인하지 못했어요. (" + ((e && e.code) || e) + ")"; rerender(); });
  AUTH.onAuthStateChanged(async u => {
    UID = u ? u.uid : null; USER_EMAIL = u ? (u.email || "").toLowerCase() : null;
    IS_ADMIN = !!(USER_EMAIL && (CONFIG.admins || []).map(x => String(x).toLowerCase()).includes(USER_EMAIL));
    showAdminBtn(); watchFeedback(); rerender();
    if (!UID) return;
    try {
      const st = await DB.doc("data/users/" + UID + "/state").get();
      if (st.exists) { const r = st.data(); if ((r.updatedAt || 0) > (S.updatedAt || 0)) { S = Object.assign(S, JSON.parse(r.json)); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} lastSynced = r.json; rerender(); } }
      else scheduleSync();
    } catch (e) {}
  });
}
function signIn() {
  if (!AUTH) return;
  const p = new firebase.auth.GoogleAuthProvider();
  // 홈 화면 앱(아이폰)에서는 팝업이 막히므로 화면 전환 방식으로 로그인해요
  (isStandalone() ? AUTH.signInWithRedirect(p) : AUTH.signInWithPopup(p).catch(() => AUTH.signInWithRedirect(p)))
    .catch(e => { adminMsg = "로그인하지 못했어요. (" + ((e && e.code) || e) + ")"; rerender(); });
}
function pwSignIn(email, pw) {
  if (!AUTH) return;
  if (!email || !pw) { adminMsg = "이메일과 비밀번호를 넣어 주세요."; rerender(); return; }
  AUTH.signInWithEmailAndPassword(email, pw).then(() => { adminMsg = ""; adminView = true; rerender(); })
    .catch(e => { const c = (e && e.code) || ""; adminMsg = /wrong-password|invalid-credential|user-not-found|invalid-email|invalid-login/.test(c) ? "이메일이나 비밀번호가 맞지 않아요." : c === "auth/too-many-requests" ? "여러 번 틀려서 잠시 막혔어요. 조금 뒤 다시 해 주세요." : "로그인하지 못했어요. (" + (c || e) + ")"; rerender(); });
}
document.addEventListener("submit", e => {
  if (!e.target.matches || !e.target.matches("[data-pwform]")) return;
  e.preventDefault();
  const em = document.getElementById("adEmail").value.trim(), pw = document.getElementById("adPw").value;
  if (document.activeElement) document.activeElement.blur();
  pwSignIn(em, pw);
});
function showAdminBtn() { const b = document.getElementById("adminBtn"); b.hidden = !(CLOUD === "on" || LOCAL_ADMIN); b.textContent = IS_ADMIN || LOCAL_ADMIN ? "관리자" : "로그인"; }

/* ---------- 관리자 화면 ---------- */
let adminView = false, adminSec = "notice", adminCourse = null, adminMsg = "";
function courseText(co) {
  return co.groups.map(g => (g.title ? "# " + g.title + "\n" : "") + g.items.map(it => it[0] + " | " + refOf(memoKey(it[1], it[2], it[3]))).join("\n")).join("\n");
}
function parseRef(str) {
  const t = String(str).replace(/\s+/g, "");
  const m = t.match(/^(.+?)(\d+):([\d,\-~]+)$/); if (!m) return null;
  const name = m[1]; let b = BOOKS.findIndex(x => x.ko === name); if (b < 0) b = ABBR.indexOf(name); if (b < 0) return null;
  const c = +m[2]; if (c < 1 || c > BOOKS[b].n) return null;
  const vs = []; for (const part of m[3].split(",")) { const [x, y] = part.split(/[-~]/).map(Number); if (!x) return null; for (let v = x; v <= (y || x); v++) vs.push(v); }
  return { b, c, vs };
}
function parseCourseText(text) {
  const groups = [], bad = []; let g = { title: "", code: "", items: [] };
  text.split("\n").map(l => l.trim()).filter(Boolean).forEach(line => {
    if (line.startsWith("#")) { if (g.items.length || g.title) groups.push(g); const title = line.replace(/^#+\s*/, ""); g = { title, code: (title.match(/^([A-Z])\s/) || [])[1] || "", items: [] }; return; }
    const [topic, ref] = line.split("|").map(x => (x || "").trim()); const p = ref && parseRef(ref);
    if (!topic || !p) { bad.push(line); return; }
    g.items.push([topic, p.b, p.c, p.vs]);
  });
  if (g.items.length || g.title) groups.push(g);
  return { groups, bad };
}
const NOTE_SECS = [["exp", "[설명]"], ["bg", "[배경]"], ["exp_en", "[설명 EN]"], ["bg_en", "[배경 EN]"], ["exp_my", "[설명 MY]"], ["bg_my", "[배경 MY]"]];
function noteText(b, c) {
  const r = richFor(b, c) || {};
  return NOTE_SECS.map(([k, label]) => {
    const v = r[k];
    if (k.startsWith("exp")) { const o = v || {}; const ks = Object.keys(o).sort((x, y) => x - y); return label + "\n" + (ks.length ? ks.map(n => n + ": " + o[n]).join("\n") : (k === "exp" ? "1: " : "")); }
    return label + "\n" + (v || []).join("\n");
  }).join("\n\n");
}
function parseNoteText(text) {
  const out = { exp: {}, bg: [], exp_en: {}, bg_en: [], exp_my: {}, bg_my: [] }; let sec = "";
  text.split("\n").forEach(l => {
    const t = l.trim(); const hit = NOTE_SECS.find(x => x[1] === t); if (hit) { sec = hit[0]; return; } if (!t || !sec) return;
    if (sec.startsWith("exp")) { const m = t.match(/^(\d+)\s*[:.]\s*(.+)$/); if (m) out[sec][m[1]] = m[2]; } else out[sec].push(t);
  });
  return out;
}
async function adminWrite(path, data, okMsg) {
  if (!DB || !IS_ADMIN) { adminMsg = "서버에 연결되지 않아 저장할 수 없어요."; return false; }
  try { if (data === null) await DB.doc(path).delete(); else await DB.doc(path).set(data); adminMsg = ""; toast(okMsg); return true; }
  catch (e) { adminMsg = e && e.code === "permission-denied" ? "저장할 권한이 없어요. 관리자만 고칠 수 있어요." : "저장하지 못했어요. 잠시 뒤 다시 시도해 주세요. (" + ((e && e.code) || e) + ")"; return false; }
}
function renderAdmin() {
  if (CLOUD === "on" && !IS_ADMIN) {
    view.innerHTML = `<div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div class="qt-head"><h2>${UID ? "내 계정" : "로그인"}</h2><button class="chip" data-adminclose="1">닫기</button></div>
      ${UID ? `<p class="hint">${esc(USER_EMAIL || "")} 로 로그인했어요. 내 QT·암송 기록이 이 계정에 저장돼서 다른 기기에서도 이어서 볼 수 있어요.</p>
        <p class="note">관리자 화면은 관리자로 등록된 계정만 열 수 있어요.</p><button class="btn" data-signout="1">로그아웃</button>`
      : `<p class="hint">구글 계정으로 로그인하면 내 QT·암송 기록을 다른 기기에서도 이어서 볼 수 있어요. 관리자는 로그인하면 공지와 일정을 올릴 수 있어요.</p>
        <button class="btn primary" data-signin="1">구글로 로그인</button>
        <details${adminMsg ? " open" : ""} style="margin-top:6px"><summary class="hint" style="cursor:pointer">관리자 로그인 (이메일·비밀번호)</summary>
          <form data-pwform="1" style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
            <input id="adEmail" type="email" autocomplete="username" placeholder="관리자 이메일" style="font:inherit;font-size:16px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)">
            <input id="adPw" type="password" autocomplete="current-password" placeholder="비밀번호" style="font:inherit;font-size:16px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)">
            <button class="btn primary" type="submit">로그인</button></form></details>`}
      ${adminMsg ? `<p class="note" style="color:var(--bad)">${esc(adminMsg)}</p>` : ""}</div>
      <div class="card" style="display:flex;gap:12px;align-items:center"><div style="flex:1"><h3 style="margin:0">💌 의견 보내기</h3><p class="hint" style="margin:2px 0 0">로그인하지 않아도 보낼 수 있어요.</p></div><button class="btn" data-fbgo="1" style="white-space:nowrap">쓰기</button></div>`;
    return;
  }
  let h = `<div class="card" style="display:flex;flex-direction:column;gap:8px">
    <div class="qt-head"><h2>관리자</h2><button class="chip" data-adminclose="1">닫기</button></div>
    <p class="hint">서버: ${CLOUD === "on" ? (IS_ADMIN ? "연결됨 · 여기서 고친 내용은 모든 사용자에게 바로 반영돼요" : "연결됨 · 읽기 전용") : CLOUD === "connecting" ? "연결 중…" : "연결 안 됨 · 이 기기에서만 확인할 수 있어요"}</p>
    ${adminMsg ? `<p class="note" style="color:var(--bad)">${esc(adminMsg)}</p>` : ""}
    <div class="chips">${[["notice", "공지"], ["events", "선교회 일정"], ["qt", "QT 일정"], ["course", "암송 과정"], ["note", "장 설명"], ["feedback", "의견" + (Array.isArray(FEEDBACK) && FEEDBACK.length ? " " + FEEDBACK.length : "")]].map(([k, l]) => `<button class="chip" data-adminsec="${k}" aria-pressed="${adminSec === k}">${l}</button>`).join("")}</div>
    ${UID ? `<button class="chip" data-signout="1" style="align-self:flex-start">로그아웃 (${esc(USER_EMAIL || "")})</button>` : ""}</div>`;
  if (adminSec === "notice") {
    h += `<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3>공지</h3><p class="hint">모든 화면 맨 위에 보여요. 비워서 저장하면 내려가요.</p>
      <textarea id="adNotice" placeholder="예) 이번 주 토요일 오후 2시 성경공부 모임이 있어요">${esc(REMOTE.notice)}</textarea>
      <button class="btn primary" data-adsave="notice">공지 저장</button></div>`;
  } else if (adminSec === "events") {
    h += adminEventsHtml();
  } else if (adminSec === "feedback") {
    h += adminFeedbackHtml();
  } else if (adminSec === "qt") {
    const months = Object.keys(REMOTE.qt).sort();
    h += `<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3>올라간 QT 일정</h3>
      ${months.length ? months.map(m => `<div class="row"><span>${m.replace("-", "년 ")}월 · ${REMOTE.qt[m].filter(Boolean).length}일</span><button class="chip" data-addelqt="${m}">삭제</button></div>`).join("") : `<p class="hint">아직 서버에 올라간 달이 없어요.</p>`}
      <button class="btn primary" data-adqt="1">새 달 일정 올리기</button></div>`;
  } else if (adminSec === "course") {
    if (!adminCourse) adminCourse = COURSES[0] ? COURSES[0].id : "new";
    const co = COURSES.find(x => x.id === adminCourse);
    const inp = 'style="font:inherit;font-size:16px;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)"';
    h += `<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3>암송 과정</h3>
      <div class="chips">${COURSES.map(x => `<button class="chip" data-adcourse="${x.id}" aria-pressed="${adminCourse === x.id}">${esc(x.name)}</button>`).join("")}<button class="chip" data-adcourse="new" aria-pressed="${adminCourse === "new"}">+ 새 과정</button></div>
      <label class="hint" for="adCoName">과정 이름</label><input id="adCoName" ${inp} value="${esc(co ? co.name : "")}" placeholder="예) DEP">
      <label class="hint" for="adCoDesc">설명</label><input id="adCoDesc" ${inp} value="${esc(co ? co.desc : "")}">
      <label class="hint" for="adCoText">한 줄에 한 구절: <b>주제 | 장절</b>. 시리즈 제목은 <b># A 새로운 삶</b>처럼 #으로 시작해요.</label>
      <textarea id="adCoText" style="min-height:260px;font-family:var(--font-body);font-size:16px">${esc(co ? courseText(co) : "# A 첫 시리즈\n구원의 확신 | 요일 5:11-12")}</textarea>
      <div class="btn-row">${co ? `<button class="btn warn" data-addelcourse="1">과정 삭제</button>` : ""}<button class="btn primary" data-adsave="course">과정 저장</button></div></div>`;
  } else {
    const { b, c } = S.pos;
    h += `<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3>장 설명 · ${refName(b, c)}</h3>
      <p class="hint">읽기 탭에서 고칠 장을 먼저 열고 오세요. [설명] 아래에는 "절번호: 쉬운 설명", [배경] 아래에는 장 끝 배경 이야기를 문단마다 한 줄씩 써요. EN은 영어, MY는 미얀마어예요. 같은 순서로 쓰면 번역끼리 짝지어 보여요.</p>
      <textarea id="adNote" style="min-height:280px;font-family:var(--font-body);font-size:16px">${esc(noteText(b, c))}</textarea>
      <div class="btn-row">${REMOTE.notes[b + ":" + c] ? `<button class="btn warn" data-addelnote="1">설명 삭제</button>` : ""}<button class="btn primary" data-adsave="note">설명 저장</button></div></div>`;
  }
  view.innerHTML = h;
}

async function render() {
  document.querySelectorAll("nav.tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === S.tab));
  document.body.classList.toggle("big", !!S.big);
  document.getElementById("bigBtn").setAttribute("aria-pressed", !!S.big);
  if (!BOOKS.length) return;
  try {
    if (adminView) renderAdmin();
    else if (copyTarget) renderCopy();
    else if (S.tab === "qt") await renderQT();
    else if (S.tab === "read") await renderRead();
    else if (S.tab === "memo") await renderMemo();
    else if (S.tab === "events") renderEvents();
    else await renderQuiz();
    askFab();
  } catch (e) {
    view.innerHTML = `<div class="card" style="display:flex;flex-direction:column;gap:10px"><h2>본문을 불러오지 못했어요</h2>
      <p style="margin:0;font-size:15px;color:var(--bad);word-break:break-all">오류 내용: ${esc((e && (e.name + ": " + e.message)) || String(e))}</p>
      <p class="hint">처음 한 번은 인터넷 연결이 필요해요. 이 화면을 캡처해서 보내주세요.</p><button class="btn primary" data-retryload="1">다시 시도</button></div>`;
  }
}

/* =========================================================
   5. 동작
   ========================================================= */
const main = document.getElementById("main");
document.querySelector("nav.tabs").addEventListener("click", e => {
  const b = e.target.closest("[data-tab]"); if (!b) return;
  S.tab = b.dataset.tab; adminView = false; qtUpload = false; picker = null; copyTarget = null; memoSel = null; save(); render(); main.scrollTop = 0;
});
document.getElementById("bigBtn").addEventListener("click", () => { S.big = !S.big; save(); render(); });
document.getElementById("adminBtn").addEventListener("click", () => { adminView = !adminView; adminMsg = ""; render(); main.scrollTop = 0; });

async function addMemo(b, c, v) {
  const k = b + ":" + c + ":" + v;
  if (S.memo[k]) return false;
  S.memo[k] = { level: 0, next: today() };
  return true;
}

view.addEventListener("click", async e => {
  const t = e.target.closest("button,[data-blank]"); if (!t) return;
  const d = t.dataset;
  const { b, c } = S.pos;
  let scrollTop = false;
  if (d.open === "books") { picker = "books"; scrollTop = true; }
  else if (d.close) picker = null;
  else if (d.book != null) { picker = Number(d.book); scrollTop = true; }
  else if (d.ch) { S.pos = { b: picker, c: Number(d.ch) }; picker = null; openVerse = null; scrollTop = true; }
  else if (d.step) {
    let nb = b, nc = c + Number(d.step);
    if (nc < 1) { nb = (b + 65) % 66; nc = BOOKS[nb].n; }
    if (nc > BOOKS[nb].n) { nb = (b + 1) % 66; nc = 1; }
    S.pos = { b: nb, c: nc }; openVerse = null; scrollTop = true;
  }
  else if (d.lang) { S.langs[d.lang] = !S.langs[d.lang]; if (!S.langs.ko && !S.langs.en && !S.langs.my) S.langs[d.lang] = true; }
  else if (d.verse) { openVerse = openVerse === Number(d.verse) ? null : Number(d.verse); }
  else if (d.ask) { openChat(b, c, Number(d.ask)); return; }
  else if (d.askch) { openChat(b, c, 0); return; }
  else if (d.addmemo) { if (await addMemo(b, c, Number(d.addmemo))) toast("암송 목록에 추가했어요"); }
  else if (d.clip) {
    const row = (await getCh(b, c)).find(x => x[0] === Number(d.clip));
    const txt = `${row[1]}\n— ${shortRef(b, c, row[0])} (개역한글)`;
    try { await navigator.clipboard.writeText(txt); toast("복사했어요. 카카오톡에 붙여넣어 보세요"); } catch (err) { toast("이 화면에서는 복사가 막혀 있어요"); }
    return;
  }
  else if (d.copyverse) {
    const row = (await getCh(b, c)).find(x => x[0] === Number(d.copyverse));
    copyTarget = { b, c, v: row[0], ko: row[1] }; copyText = ""; copyResult = null; scrollTop = true;
  }
  else if (d.endcopy) { copyTarget = null; }
  else if (d.markread) {
    const k = b + ":" + c;
    if (S.read[k]) delete S.read[k]; else { S.read[k] = today(); toast("통독 진도에 기록했어요"); }
  }
  else if (d.course) { memoCourse = d.course; }
  else if (d.cardedit) { cardEdit = true; }
  else if (d.cardcancel) { cardEdit = false; }
  else if (d.cardsave) { const v = document.getElementById("cardText").value.trim(); S.card = S.card || {}; if (v) S.card[memoSel] = v; cardEdit = false; copyResult = null; toast("카드 본문으로 저장했어요"); }
  else if (d.cardreset) { delete S.card[memoSel]; copyResult = null; }
  else if (d.pick) { cardEdit = false; memoSel = d.pick; revealed = {}; copyText = ""; copyResult = null; memoLang = "ko"; }
  else if (d.back) { memoSel = null; cardEdit = false; }
  else if (d.mlang) { memoLang = d.mlang; revealed = {}; copyResult = null; copyText = ""; }
  else if (d.mode) { memoMode = d.mode; revealed = {}; copyResult = null; }
  else if (d.blank) revealed[d.blank] = true;
  else if (d.check) {
    copyText = document.getElementById("typed").value;
    const target = copyTarget ? copyTarget.ko : (memoLang === "ko" && S.card && S.card[memoSel]) || memoCur[memoLang];
    copyResult = diffHtml(target, copyText);
  }
  else if (d.grade) {
    const m = S.memo[memoSel] || (S.memo[memoSel] = { level: 0 });
    m.level = d.grade === "1" ? Math.min((m.level || 0) + 1, INTERVALS.length) : 0;
    m.next = addDays(today(), INTERVALS[Math.max(m.level - 1, 0)]);
    toast(d.grade === "1" ? `${INTERVALS[m.level - 1]}일 뒤에 다시 복습해요` : "내일 다시 복습해요");
    memoSel = null;
  }
  else if (d.remove) { delete S.memo[memoSel]; memoSel = null; }
  else if (d.opt != null && quizPicked == null) { quizPicked = Number(d.opt); if (quizPicked === S.quiz[today()].qs[quizPos].a) quizScore++; }
  else if (d.next) {
    quizPicked = null;
    if (quizPos < 2) quizPos++;
    else {
      const T = S.quiz[today()];
      const first = !T.everDone;
      T.score = quizScore; T.finished = true; T.everDone = true;
      if (first) { S.streak = S.lastQuiz === addDays(today(), -1) ? S.streak + 1 : 1; S.lastQuiz = today(); }
      quizPos = 0; quizScore = 0;
    }
  }
  else if (d.retry) { S.quiz[today()].finished = false; quizPos = 0; quizScore = 0; quizPicked = null; }
  else if (d.qtday) { qtSel = d.qtday; scrollTop = true; }
  else if (d.qttoday) { qtSel = today(); qtMonth = today().slice(0, 7); }
  else if (d.qtmon) { const [y, m] = qtMonth.split("-").map(Number); const nd = new Date(y, m - 1 + Number(d.qtmon), 1); qtMonth = nd.getFullYear() + "-" + String(nd.getMonth() + 1).padStart(2, "0"); }
  else if (d.qtstep || d.qtall) {
    S.qtSteps = S.qtSteps || {}; const st = S.qtSteps[qtSel] || (S.qtSteps[qtSel] = {});
    const n = document.getElementById("qtNote"); if (n && n.value.trim()) S.qtNote[qtSel] = n.value.trim();
    if (d.qtall) QT_STEPS.forEach(x => st[x[0]] = true); else st[d.qtstep] = !st[d.qtstep];
    const all = QT_STEPS.every(x => st[x[0]]), was = !!S.qtDone[qtSel];
    if (all) S.qtDone[qtSel] = true; else delete S.qtDone[qtSel];
    if (all && !was) toast((qtSel === today() ? "오늘 QT 완료! 연속 " + qtStreak() + "일째예요" : "QT 완료로 체크했어요"));
  }
  else if (d.remind) { S.qtRemind = Number(d.remind); toast("알림 시간을 바꿨어요"); }
  else if (d.gotoqt) { S.tab = "qt"; qtSel = today(); qtMonth = today().slice(0, 7); qtUpload = false; picker = null; copyTarget = null; memoSel = null; scrollTop = true; }
  else if (d.qtdone) {
    const n = document.getElementById("qtNote"); if (n && n.value.trim()) S.qtNote[qtSel] = n.value.trim();
    if (S.qtDone[qtSel]) delete S.qtDone[qtSel]; else { S.qtDone[qtSel] = true; toast(qtSel === today() ? "오늘 QT 완료! 연속 " + qtStreak() + "일째예요" : "체크했어요"); }
  }
  else if (d.qtupload) { qtUpload = true; qtPreview = null; scrollTop = true; }
  else if (d.qtclose) { qtUpload = false; qtPreview = null; }
  else if (d.qtparse) { const ym = document.getElementById("qtYm").value, text = document.getElementById("qtText").value; if (!ym) { toast("달을 골라주세요"); return; } qtPreview = Object.assign({ ym, text }, parsePlanText(text, ym)); }
  else if (d.qtsave) {
    if (DB && IS_ADMIN) { if (!await adminWrite("qt/" + qtPreview.ym, { days: qtPreview.out, updatedAt: Date.now() }, qtPreview.ym.replace("-", "년 ") + "월 QT 일정을 올렸어요")) { toast(adminMsg); return; } }
    else S.qtPlan[qtPreview.ym] = qtPreview.out; qtMonth = qtPreview.ym; toast(qtPreview.ym.replace("-", "년 ") + "월 QT 일정을 저장했어요"); qtUpload = false; qtPreview = null; }
  else if (d.gotoev) { S.tab = "events"; adminView = false; qtUpload = false; picker = null; copyTarget = null; memoSel = null; scrollTop = true; }
  else if (d.evkind) { const f = readEventForm(); evEdit = Object.assign(evEdit || {}, f, { kind: d.evkind }); }
  else if (d.evedit) { evEdit = Object.assign({}, allEvents().find(e => e.id === d.evedit)); scrollTop = true; }
  else if (d.evcancel) { evEdit = null; }
  else if (d.evdel) {
    if (CLOUD === "on") await adminWrite("events/" + d.evdel, null, "일정을 삭제했어요");
    else { S.localEvents = (S.localEvents || []).filter(e => e.id !== d.evdel); toast("일정을 삭제했어요"); }
  }
  else if (d.evsave) {
    const f = readEventForm();
    if (!f.title || !f.date) { adminMsg = "제목과 날짜를 써주세요."; }
    else {
      const id = (evEdit && evEdit.id) || "e" + Date.now().toString(36);
      const data = { title: f.title, kind: f.kind, date: f.date, time: f.time, place: f.place, note: f.note, weekly: f.weekly, until: f.weekly ? f.until : "", updatedAt: Date.now() };
      if (CLOUD === "on") { if (await adminWrite("events/" + id, data, "일정을 올렸어요")) evEdit = null; }
      else { S.localEvents = (S.localEvents || []).filter(e => e.id !== id).concat([cleanEvent(id, data)]); evEdit = null; adminMsg = ""; toast("일정을 저장했어요 (이 기기에만)"); }
    }
  }
  else if (d.adminclose) { adminView = false; adminMsg = ""; }
  else if (d.adminsec) { adminSec = d.adminsec; adminMsg = ""; }
  else if (d.adcourse) { adminCourse = d.adcourse; }
  else if (d.adqt) { adminView = false; S.tab = "qt"; qtUpload = true; qtPreview = null; scrollTop = true; }
  else if (d.addelqt) { await adminWrite("qt/" + d.addelqt, null, "삭제했어요"); }
  else if (d.addelnote) { await adminWrite("notes/" + S.pos.b + "-" + S.pos.c, null, "설명을 지웠어요"); }
  else if (d.addelcourse) { if (await adminWrite("courses/" + adminCourse, null, "과정을 지웠어요")) adminCourse = null; }
  else if (d.adsave === "notice") { await adminWrite("app/notice", { text: document.getElementById("adNotice").value.trim(), updatedAt: Date.now() }, "공지를 저장했어요"); }
  else if (d.adsave === "note") { const r = parseNoteText(document.getElementById("adNote").value); const old = REMOTE.notes[S.pos.b + ":" + S.pos.c] || RICH[S.pos.b + ":" + S.pos.c] || {}; await adminWrite("notes/" + S.pos.b + "-" + S.pos.c, Object.assign({}, r, old.quiz ? { quiz: old.quiz } : {}, { updatedAt: Date.now() }), "설명을 저장했어요"); }
  else if (d.adsave === "course") {
    const name = document.getElementById("adCoName").value.trim(), desc = document.getElementById("adCoDesc").value.trim();
    const r = parseCourseText(document.getElementById("adCoText").value);
    if (!name) { adminMsg = "과정 이름을 써주세요."; }
    else if (r.bad.length) { adminMsg = "못 읽은 줄이 있어요: " + r.bad.join(" / "); }
    else {
      let id = adminCourse === "new" ? "c" + Date.now().toString(36) : adminCourse;
      const order = adminCourse === "new" ? COURSES.length : Math.max(0, COURSES.findIndex(x => x.id === id));
      if (!REMOTE.courses) for (let i = 0; i < COURSES.length; i++) if (COURSES[i].id !== id) await adminWrite("courses/" + COURSES[i].id, courseToDb(COURSES[i], i), "기본 과정을 서버에 올렸어요");
      if (await adminWrite("courses/" + id, courseToDb({ name, desc, groups: r.groups }, order), "과정을 저장했어요")) adminCourse = id;
    }
  }
  else if (d.fbgo) { adminView = false; S.tab = "events"; save(); fbOpen = true; fbMsg = ""; await render(); const t = document.getElementById("fbText"); if (t) { t.scrollIntoView({ block: "center" }); t.focus(); } return; }
  else if (d.fbopen) { fbOpen = true; fbMsg = ""; await render(); const t = document.getElementById("fbText"); if (t) { t.scrollIntoView({ block: "center" }); t.focus(); } return; }
  else if (d.fbclose) { fbOpen = false; fbMsg = ""; }
  else if (d.fbsend) { if (document.activeElement) document.activeElement.blur(); await sendFeedback(); }
  else if (d.fbdel) { if (CLOUD === "on") await adminWrite("feedback/" + d.fbdel, null, "의견을 지웠어요"); }
  else if (d.signin) { signIn(); return; }
  else if (d.signout) { if (AUTH) await AUTH.signOut(); adminView = false; }
  else if (d.install) { if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (err) {} installEvt = null; } }
  else if (d.hideinstall) { S.hideInstall = true; }
  else if (d.retryload) { for (const k in cache) delete cache[k]; }
  else if (d.pushon) { pushOn(); return; }
  else if (d.pushoff) { pushOff(); return; }
  else if (d.pushtest) { pushTest(); return; }
  else return;
  save(); await render(); if (scrollTop) main.scrollTop = 0;
});
view.addEventListener("input", e => {
  if (e.target.id === "typed") copyText = e.target.value;
  if (e.target.id === "fbText") fbDraft.text = e.target.value;
  if (e.target.id === "fbName") fbDraft.name = e.target.value;
  if (e.target.id === "qtNote") { S.qtNote[qtSel] = e.target.value; save(); }
});
view.addEventListener("change", e => {
  const id = e.target.id;
  if (id === "pushEv") { P.ev = e.target.checked; pushChanged(); }
  else if (id === "pushQtOn") { P.qtOn = e.target.checked; const q = document.getElementById("pushQt"); if (q) q.disabled = !P.qtOn; pushChanged(); }
  else if (id === "pushQt" && /^\d{2}:\d{2}$/.test(e.target.value)) { P.qt = e.target.value; pushChanged(); }
});
view.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset && e.target.dataset.blank) { e.preventDefault(); e.target.click(); } });

// 앱을 다시 열었을 때 날짜가 바뀌었으면 오늘 화면으로 새로 그려요
let lastDay = today();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && today() !== lastDay) { lastDay = today(); qtSel = null; qtMonth = null; rerender(); } });

if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
// 알림을 눌러 열면 일정 화면으로
{ const m = location.search.match(/[?&]tab=(events|qt)\b/); if (m) { S.tab = m[1]; try { history.replaceState(null, "", location.pathname); } catch (e) {} } }
checkPush().then(rerender);

(async () => {
  try { BOOKS = await (await fetch("data/books.json")).json(); }
  catch (e) { view.innerHTML = `<div class="card"><h2>앱을 불러오지 못했어요</h2><p class="hint">인터넷 연결을 확인하고 다시 열어 주세요.</p></div>`; return; }
  render();
  initCloud();
})();

// ── 말씀 도우미 채팅: 구절을 눌러 "이 말씀 물어보기"를 누르면 아래에서 채팅 창이 열려요 ──
// config.js의 ai.endpoint에 도우미 서버 주소가 있으면 앱 안에서 바로 답하고,
// 비어 있으면 질문을 담아 Claude 앱(claude.ai)을 열어요.
let chat = null; // { ref, passage, msgs: [{role, content}], busy }
const AI_URL = ((window.ABIDE_CONFIG || {}).ai || {}).endpoint || "";
const ASK_CHIPS = ["이 말씀이 무슨 뜻이에요?", "이 말씀의 배경을 알려 주세요", "오늘 내 삶에 어떻게 적용할 수 있을까요?"];

async function openChat(b, c, v, v2) {
  const rows = await getCh(b, c);
  let passage, ref;
  if (v && v2 && v2 !== v) {
    ref = shortRef(b, c, v) + "-" + v2;
    passage = `${ref} (개역한글)\n` + rows.filter(r => r[0] >= v && r[0] <= v2).map(r => r[0] + " " + r[1]).join("\n");
    if (passage.length > 2900) passage = passage.slice(0, 2900) + " …";
  } else if (v) {
    const row = rows.find(x => x[0] === v);
    ref = shortRef(b, c, v);
    passage = `${ref} (개역한글) ${row[1]}` + (row[2] ? `\n${BOOKS[b].en || ""} ${c}:${v} (WEB) ${row[2]}` : "") + (row[3] ? `\n(Judson) ${row[3]}` : "");
  } else {
    ref = refName(b, c);
    passage = `${ref} (개역한글)\n` + rows.map(r => r[0] + " " + r[1]).join("\n");
    if (passage.length > 2900) passage = passage.slice(0, 2900) + " …";
  }
  chat = { ref, passage, msgs: [], busy: false };
  renderChat();
  setTimeout(() => { const i = document.getElementById("chatInput"); if (i) i.focus(); }, 50);
}

// 오늘 QT·읽기 화면 오른쪽 아래에 늘 보이는 "말씀 묻기" 버튼
function askFab() {
  let f = document.getElementById("askFab");
  const qp = S.tab === "qt" && !qtUpload && qtFor(qtSel || today()) && parsePassage(qtFor(qtSel || today()));
  const show = !adminView && !copyTarget && !chat && ((S.tab === "read" && picker == null) || qp);
  if (!show) { if (f) f.remove(); return; }
  if (!f) {
    f = document.createElement("button"); f.id = "askFab"; f.className = "ask-fab"; f.textContent = "💬 말씀 묻기";
    f.addEventListener("click", () => {
      const p = S.tab === "qt" && parsePassage(qtFor(qtSel || today()) || "");
      if (p) openChat(p.b, p.c, p.v1 || 0, p.v2 || 0); else openChat(S.pos.b, S.pos.c, 0);
    });
    document.body.appendChild(f);
  }
}

function renderChat() {
  let el = document.getElementById("chatSheet");
  askFab();
  if (!chat) { if (el) el.remove(); document.body.classList.remove("chat-open"); return; }
  if (!el) { el = document.createElement("div"); el.id = "chatSheet"; el.className = "chat-wrap"; document.body.appendChild(el); bindChat(el); }
  document.body.classList.add("chat-open");
  const bubbles = chat.msgs.map(m => `<div class="bubble ${m.role === "user" ? "me" : "ai"}">${esc(m.content).replace(/\n/g, "<br>") || (chat.busy ? '<span class="dots">생각하는 중…</span>' : "")}</div>`).join("");
  el.innerHTML = `<div class="chat-back" data-chatclose="1"></div>
    <section class="chat" role="dialog" aria-label="말씀 도우미">
      <div class="chat-head"><div><b>말씀 도우미</b><div class="hint">${esc(chat.ref)}</div></div><button class="chip" data-chatclose="1">닫기</button></div>
      <div class="chat-body" id="chatBody">
        ${chat.msgs.length ? bubbles : `<p class="hint">궁금한 것을 물어보세요. 예를 들면:</p>`}
        ${chat.busy ? "" : `<div class="chat-chips">${(chat.msgs.length ? ["더 쉽게 설명해 주세요", "함께 읽을 구절을 알려 주세요"] : ASK_CHIPS).map(q => `<button class="chip" data-chatq="${esc(q)}">${esc(q)}</button>`).join("")}</div>`}
      </div>
      <form class="chat-form" id="chatForm">
        <textarea id="chatInput" rows="1" placeholder="질문을 써 주세요" ${chat.busy ? "disabled" : ""}></textarea>
        <button class="btn primary" type="submit" ${chat.busy ? "disabled" : ""}>${AI_URL ? "보내기" : "물어보기"}</button>
      </form>
      <p class="note chat-note">${AI_URL ? "AI가 만든 설명이라 틀릴 수 있어요. 중요한 것은 목회자와 함께 확인해요." : "Claude 앱이나 claude.ai가 열려요. Claude 계정이 있어야 해요."}</p>
    </section>`;
  const body = document.getElementById("chatBody"); body.scrollTop = body.scrollHeight;
}

function bindChat(el) {
  el.addEventListener("click", e => {
    const t = e.target.closest("[data-chatclose],[data-chatq]"); if (!t) return;
    if (t.dataset.chatclose) { if (!chat.busy) { chat = null; renderChat(); } return; }
    askChat(t.dataset.chatq);
  });
  el.addEventListener("submit", e => { e.preventDefault(); const i = document.getElementById("chatInput"); askChat(i.value); });
  el.addEventListener("keydown", e => { if (e.target.id === "chatInput" && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); askChat(e.target.value); } });
}

async function askChat(q) {
  q = (q || "").trim(); if (!q || !chat || chat.busy) return;
  if (!AI_URL) {
    const prompt = `다음 성경 말씀에 대해 질문이 있어요. 처음 믿는 사람도 이해할 수 있게 쉽고 따뜻하게 설명해 주세요.\n\n${chat.passage}\n\n질문: ${q}`;
    window.open("https://claude.ai/new?q=" + encodeURIComponent(prompt), "_blank");
    return;
  }
  const i = document.getElementById("chatInput"); if (i) i.value = "";
  chat.msgs.push({ role: "user", content: q });
  const ans = { role: "assistant", content: "" };
  chat.msgs.push(ans); chat.busy = true; renderChat();
  const cur = chat;
  try {
    const r = await fetch(AI_URL, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passage: cur.passage, messages: cur.msgs.slice(0, -1).filter(m => !m.error && m.content) }) });
    if (!r.ok) { let m = "답을 받지 못했어요."; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "", stop = null, lastDraw = 0;
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = block.split("\n").find(l => l.startsWith("data:")); if (!line) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
        if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") ans.content += ev.delta.text;
        else if (ev.type === "message_delta" && ev.delta && ev.delta.stop_reason) stop = ev.delta.stop_reason;
        else if (ev.type === "error") throw new Error("답하는 중에 문제가 생겼어요. 다시 물어봐 주세요.");
      }
      if (chat === cur && Date.now() - lastDraw > 120) { lastDraw = Date.now(); renderChat(); }
    }
    if (stop === "refusal") ans.content += (ans.content ? "\n\n" : "") + "(이 질문에는 답하기 어려워요. 다르게 물어봐 주세요.)";
    if (!ans.content.trim()) ans.content = "답이 비어 있어요. 다시 물어봐 주세요.";
  } catch (err) {
    ans.content = (ans.content ? ans.content + "\n\n" : "") + "⚠ " + (err.message === "Failed to fetch" ? "인터넷 연결을 확인해 주세요." : err.message);
    ans.error = true;
  }
  // 실패한 질문과 답은 다음 질문 때 서버로 보내지 않아요
  if (ans.error) cur.msgs[cur.msgs.length - 2].error = true;
  cur.busy = false;
  if (chat === cur) renderChat();
}
