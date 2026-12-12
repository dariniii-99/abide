// Abide 설정 파일
// 공지·선교회 일정·QT 일정·암송 과정·장 설명을 모든 사람과 나누려면 Firebase 설정을 아래에 넣어요.
// 비워 두면 앱은 서버 없이 동작하고, 기록은 각 기기에만 저장돼요.
window.ABIDE_CONFIG = {
  firebase: null,
  // 예) firebase: { apiKey: "...", authDomain: "...", projectId: "...", appId: "..." },
  admins: [],
  // 예) admins: ["관리자이메일@gmail.com"]
  // 말씀 도우미(AI 채팅) 서버 주소. 비워 두면 질문을 담아 Claude 앱을 열어요.
  ai: { endpoint: "" }
  // 예) ai: { endpoint: "https://abide-ai.이름.workers.dev" }
};
