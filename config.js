// Abide 설정 파일
// 공지·선교회 일정·QT 일정·암송 과정·장 설명을 모든 사람과 나누는 Firebase 설정이에요.
// 관리자를 바꾸려면 아래 admins 와 firestore.rules 의 이메일 목록을 함께 고쳐요.
window.ABIDE_CONFIG = {
  firebase: {
    apiKey: "AIzaSyCcjJmZ9QmDAeLvodf5EisIu32Gl0vaQ0Y",
    authDomain: "abide-3ace7.firebaseapp.com",
    projectId: "abide-3ace7",
    storageBucket: "abide-3ace7.firebasestorage.app",
    messagingSenderId: "197364325220",
    appId: "1:197364325220:web:e53002453532e3f5ddf871"
  },
  admins: ["ayenandalin9928@gmail.com"],
  // 말씀 도우미(AI 채팅) 서버 주소. 비워 두면 질문을 담아 Claude 앱을 열어요.
  ai: { endpoint: "" },
  // 예) ai: { endpoint: "https://abide-ai.이름.workers.dev" }
  // 휴대폰 알림 서버 (push 폴더의 Cloudflare Worker). 주소를 넣으면 일정·QT 화면에 알림 설정이 나타나요.
  push: {
    endpoint: "",
    // 예) endpoint: "https://abide-push.이름.workers.dev"
    vapidPublicKey: "BDWSGkb3n_WavfA11t1roXM7v2KTqVx1SzUTXVXDN-xpqgZZYaoP96N7SPt82BQ2eBGD52HtwO30xma2UMqIsrA"
  }
};
