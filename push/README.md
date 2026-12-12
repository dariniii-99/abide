# Abide 알림 서버 (abide-push)

Cloudflare Worker(무료 플랜). 5분마다 깨어나서 보내요:
- 📅 일정 있는 날 아침 7시(각 기기 시간대)에 오늘 일정
- 🙏 사용자가 고른 QT 시간 10분 전에 오늘 QT 본문 (+ 7시와 겹치면 일정도 함께)

## 올리는 법 (한 번만)
1. Cloudflare 대시보드 → Workers & Pages → Create application → GitHub 저장소 가져오기 → `abide`
2. 이름 `abide-push`, Root directory(경로) `push` → Deploy
3. Settings → Variables and Secrets → Secret `VAPID_PRIVATE_KEY` 추가
4. 나온 `https://abide-push.….workers.dev` 주소를 앱 `config.js` 의 `push.endpoint` 에 넣기

이후 이 폴더를 고쳐서 GitHub에 올리면 자동으로 다시 배포돼요.

## 주소
- `GET /` 상태 확인 (구독자 수)
- `POST /sub` 구독·설정 저장, `POST /unsub` 해지, `POST /test` 테스트 알림
- 구독은 Durable Object(SQLite)에 저장, 일정·QT는 Firestore 공개 데이터에서 읽어요.
