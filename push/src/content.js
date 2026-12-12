// 일정·QT 문구 도우미 (앱의 app.js·content.js와 같은 규칙)

const DOW = "일월화수목금토";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function dayNum(iso) { return Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000); }

// 그날 있는 일정 (매주 반복 포함), 시간 순
export function occurrencesOn(events, date) {
  const out = [];
  for (const e of events) {
    if (!e || typeof e.title !== "string" || !ISO.test(e.date || "")) continue;
    if (!e.weekly) { if (e.date === date) out.push(e); continue; }
    if (date < e.date) continue;
    if (ISO.test(e.until || "") && date > e.until) continue;
    if ((dayNum(date) - dayNum(e.date)) % 7 === 0) out.push(e);
  }
  return out.sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
}

export function evTime(t) {
  if (!t || !/^\d{1,2}:\d{2}/.test(t)) return "";
  const [h, m] = t.split(":").map(Number);
  return (h < 12 ? "오전 " : "오후 ") + (h % 12 || 12) + "시" + (m ? " " + m + "분" : "");
}

export function evLine(e) {
  return "• " + [evTime(e.time), String(e.title).slice(0, 80)].filter(Boolean).join(" ") + (e.place ? ` (${String(e.place).slice(0, 60)})` : "");
}

export function dateLabel(iso) {
  const d = dayNum(iso);
  return +iso.slice(5, 7) + "월 " + +iso.slice(8, 10) + "일 (" + DOW[(d + 4) % 7] + ")";
}

// 관리자가 서버에 올린 QT 일정이 없을 때 쓰는 기본 일정 (앱 content.js의 QT_DEFAULT와 같아요)
const QT_DEFAULT = {
  "2026-11": Array.from({ length: 30 }, (_, i) => "이사야 " + (13 + i) + "장"),
  "2026-12": Array.from({ length: 24 }, (_, i) => "이사야 " + (43 + i) + "장").concat(["마 1장", "마 2:1-12", "마 2:13-23", "마 3:1-12", "마 3:13-17", "마 4:1-11", "마 4:12-25"])
};
export function qtFallback(ym) { return QT_DEFAULT[ym] || []; }
