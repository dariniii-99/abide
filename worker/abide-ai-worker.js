// Abide 말씀 설명 도우미 (Cloudflare Worker)
// 앱에서 받은 질문을 Claude에게 보내고, 답을 글자가 나오는 대로 앱에 돌려줘요.
// API 키는 여기에 쓰지 않아요. Cloudflare의 "변수 및 비밀(Variables and Secrets)"에
// ANTHROPIC_API_KEY 라는 이름의 비밀(Secret)로 넣어요.
// 모델을 바꾸려면 MODEL 변수를 넣어요 (기본: claude-opus-5-5, 저렴한 모델: claude-haiku-5-5).
// Cloudflare 대시보드 편집기에는 npm 패키지를 넣을 수 없어서 Anthropic SDK 대신 fetch로 직접 불러요.

const ALLOWED_ORIGINS = ["https://dariniii-99.github.io"];
const MAX_TURNS = 12;        // 한 대화에서 주고받는 최대 횟수
const MAX_CHARS = 1500;      // 질문 하나의 최대 글자 수
const PER_IP_PER_HOUR = 30;  // 한 사람(IP)이 한 시간에 물을 수 있는 횟수
const hits = new Map();

const SYSTEM = `당신은 선교회 성경공부 앱 "Abide"의 말씀 도우미예요.
사용자는 한국어, 영어, 미얀마어를 쓰는 성도들이에요. 사용자가 쓴 언어로 답해요. 특별한 말이 없으면 한국어로 답해요.
성경 구절의 뜻을 쉽고 따뜻하게 설명해요. 처음 믿는 사람도 이해할 수 있게 쉬운 말을 써요.
- 먼저 핵심 뜻을 두세 문장으로 말해요.
- 필요하면 역사적 배경, 앞뒤 문맥, 어려운 낱말 풀이, 함께 볼 구절을 짧게 덧붙여요.
- 마지막에 삶에 적용할 수 있는 한 가지를 부드럽게 제안해요.
- 교단마다 해석이 갈리는 부분은 여러 견해가 있다고 알려 주고, 한쪽만 정답이라고 하지 않아요.
- 모르는 것은 모른다고 하고, 성경에 없는 말을 지어내지 않아요.
- 성경과 신앙, 말씀 묵상과 관계없는 질문에는 정중하게 말씀 이야기로 돌아오도록 안내해요.
- 답은 휴대폰에서 읽기 좋게 짧은 문단으로 써요. 표나 긴 목록은 피하고, 마크다운 기호(#, **)는 쓰지 않아요.
- 위기 상황(자해, 학대 등)이 보이면 따뜻하게 공감하고, 목회자나 믿을 만한 사람, 전문 상담 기관에 꼭 도움을 청하라고 권해요.`;

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}
function fail(status, msg, origin) {
  return new Response(JSON.stringify({ error: msg }), { status, headers: { "Content-Type": "application/json", ...cors(origin) } });
}
function limited(ip) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  list.push(now); hits.set(ip, list);
  return list.length > PER_IP_PER_HOUR;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "POST") return fail(405, "POST only", origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return fail(403, "허용되지 않은 곳에서 온 요청이에요", origin);
    if (!env.ANTHROPIC_API_KEY) return fail(500, "API 키가 아직 설정되지 않았어요", origin);
    if (limited(request.headers.get("CF-Connecting-IP") || "?")) return fail(429, "질문이 너무 많아요. 잠시 뒤에 다시 물어봐 주세요", origin);

    let body;
    try { body = await request.json(); } catch (e) { return fail(400, "잘못된 요청이에요", origin); }
    const msgs = Array.isArray(body.messages) ? body.messages.slice(-MAX_TURNS) : [];
    if (!msgs.length || msgs[0].role !== "user") return fail(400, "질문이 비어 있어요", origin);
    const messages = [];
    for (const m of msgs) {
      if ((m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) return fail(400, "잘못된 대화예요", origin);
      messages.push({ role: m.role, content: m.content.slice(0, MAX_CHARS * (m.role === "user" ? 1 : 4)) });
    }
    if (messages[messages.length - 1].role !== "user") return fail(400, "마지막은 질문이어야 해요", origin);

    // 지금 보고 있는 구절을 시스템 안내에 붙여요 (앱이 보낸 본문, 최대 3000자)
    const passage = typeof body.passage === "string" ? body.passage.slice(0, 3000) : "";
    const system = passage ? SYSTEM + "\n\n사용자가 지금 보고 있는 본문:\n" + passage : SYSTEM;

    const model = env.MODEL || "claude-opus-5-5";
    const payload = {
      model,
      max_tokens: 4000,
      stream: true,
      system,
      messages,
      output_config: { effort: "low" },
    };
    const headers = {
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    };
    // 안전 검사로 답이 막히면 다른 모델이 이어서 답하게 해요 (Haiku에는 이 기능이 없어요)
    if (!model.includes("haiku")) { payload.fallbacks = "default"; headers["anthropic-beta"] = "server-side-fallback-2026-07-01"; }

    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers, body: JSON.stringify(payload) });
    if (!r.ok) {
      const detail = await r.text();
      console.log("Anthropic error", r.status, detail);
      const msg = r.status === 429 ? "지금 질문이 몰려서 잠시 뒤에 다시 물어봐 주세요"
        : r.status === 401 ? "API 키가 맞지 않아요"
        : r.status === 400 && detail.includes("credit") ? "API 크레딧이 다 떨어졌어요. 관리자에게 알려 주세요"
        : "답을 받지 못했어요. 잠시 뒤에 다시 해 주세요";
      return fail(502, msg, origin);
    }
    // Claude의 스트림(SSE)을 그대로 앱에 넘겨요
    return new Response(r.body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", ...cors(origin) } });
  },
};
