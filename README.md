# ai-office-web · AI 비서실 대시보드 (GitHub Pages)

피클 AI·메타 뮤즈·OpenAI dot이 함께 일하는 **AI 비서실** 웹 대시보드입니다. 빌드 도구 없이 정적 파일(`index.html`, `styles.css`, `app.js`, `config.js`)만으로 동작하며, GitHub Pages에서 그대로 서빙됩니다.

- 배포 주소: `https://jin-s-k.github.io/ai-office-web/`
- 릴레이 서버: `ai-office-relay` (Render, 무료 플랜) — 주소를 `config.js`의 `RELAY_URL`에 넣습니다.

> ⚠️ **이 저장소는 Public 입니다. 비밀 값(API 키·토큰·비밀번호)을 절대 넣지 마세요.**
> `config.js`에는 공개 값 두 개(`GOOGLE_CLIENT_ID`, `RELAY_URL`)만 들어갑니다.

---

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 화면 뼈대 (로그인 게이트, 2개 탭, 입력창, 자료 첨부 버튼, 토스트) |
| `styles.css` | 모바일 우선 스타일 (390px 폭까지 가로 넘침 없음) |
| `app.js` | Google 로그인, 25초/28초 폴링, 채팅 렌더, ack, 회의 UI, 정리·되돌리기, 자료 첨부·PDF 텍스트 추출 |
| `config.js` | **공개 설정 2개** (`GOOGLE_CLIENT_ID`, `RELAY_URL`) |
| `.nojekyll` | GitHub Pages에서 Jekyll 처리 없이 정적 파일 그대로 서빙 |
| `README.md` | 이 문서 |

---

## 설정 (사용자가 채우는 공개 값 2개)

### 1) `GOOGLE_CLIENT_ID`

1. [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**
2. **Authorized JavaScript origins** 에 추가:
   `https://jin-s-k.github.io`
3. 발급된 클라이언트 ID를 `config.js`의 `GOOGLE_CLIENT_ID`에 붙여넣습니다.
   (같은 값을 Render의 `ai-office-relay` 환경변수 `GOOGLE_CLIENT_ID`에도 넣습니다.)

### 2) `RELAY_URL`

- Render에 배포한 `ai-office-relay` 서비스 주소 (끝에 `/` 없이). 예: `https://ai-office-relay.onrender.com`
- `config.js`의 `RELAY_URL`에 넣습니다.

둘 중 하나라도 `YOUR_…` 자리표시자 그대로면 대시보드는 로그인 대신 "설정이 아직 필요해요" 안내를 보여 줍니다.

### GitHub Pages 켜기

1. GitHub 저장소 `Jin-S-K/ai-office-web` (Public)의 **Settings → Pages** 로 갑니다.
2. **Build and deployment → Source: Deploy from a branch**, Branch: `main`, 폴더: `/ (root)` 선택 → Save.
3. 몇 분 뒤 `https://jin-s-k.github.io/ai-office-web/` 가 열립니다.

### 릴레이 쪽 설정 (참고)

`ai-office-relay` 환경변수:

- `ALLOWED_EMAILS=241231wnsrhd@gmail.com`
- `ALLOWED_ORIGINS=https://jin-s-k.github.io`

---

## 동작

### 로그인 게이트 (Google Identity Services)

- Google 로그인 버튼으로 ID 토큰을 받아 `POST $RELAY_URL/api/auth/google` 에 보내고, 서버가 돌려준 24시간 세션 토큰을 **`sessionStorage`에만** 저장합니다 (`localStorage` 사용 안 함, 탭을 닫으면 사라짐).
- API 호출이 **HTTP 401**을 받으면 즉시 세션을 지우고 로그인 화면으로 돌아갑니다.
- 403(허용되지 않은 계정), 503(서버에 Google 로그인 미설정), 네트워크 오류는 로그인 화면에 안내 문구를 보여 줍니다.

### 탭 1 · 📋 비서실 지시

- **대상 선택**: 🥒 피클 AI(`source=pickle`) / 🎨 메타 뮤즈(`source=web`) / ⚫ dot(`source=dot`)
- 1회 질문을 보내고 **25초마다 폴링**해 답변을 표시합니다.
- 완료된 답변이 화면에 표시되면 즉시 `POST /api/muse-chat/ack`로 확인 표시합니다 (미확인 항목 보존용).

### 탭 2 · 💬 에이전트 채팅방

- 전체 피드(대기+완료)를 **28초마다 동기화**해 시간순으로 보여 줍니다.
- **4인 구분**:
  - 나: 오른쪽 정렬, 카카오 노란색 `#FEE500`
  - 피클 AI: 왼쪽, 민트색 말풍선(`.bubble.pickle`) + 🥒 아바타 + 이름표
  - 메타 뮤즈: 왼쪽, 라벤더/보라색 말풍선(`.bubble.muse`) + 🎨 아바타 + 이름표
  - ⚫ dot: 왼쪽, 하늘/파란색 말풍선(`.bubble.dot`) + `.avatar.dot`(⚫) + `⚫ dot` 이름표. dot이 답할 차례이면 대기 말풍선에 `dot 답변을 기다려요`, 상태 줄에 `⚫ dot 답변을 기다려요`(파란 점)가 표시됩니다.
- **🧹 정리 / ↩️ 되돌리기**: 화면에서만 현재 대화를 숨기고/되돌립니다. 서버 데이터는 전혀 삭제하지 않습니다. 정리 중에도 새로 도착한 메시지는 표시됩니다.

### 입력창 위 토글 (비서실 지시 탭)

- `💬 1회 질문` / `🤝 자동 회의` 전환
- 자동 회의를 켜면 **참여자 선택 토글**(`2자 (뮤즈·피클)` 기본 / `3자 (뮤즈·dot·피클)`)과 참여자 수에 맞는 **턴 수 알약 버튼**이 나타납니다.
  - **2자**: `4턴` / `6턴` / `8턴` (2·3·4 라운드, 기본 `4턴`). 기존과 동일하게 `participants` 없이 전송(릴레이 기본 `["agent-room","pickle"]`).
  - **3자**: `3턴` / `6턴` / `9턴` (1·2·3 라운드, 기본 `6턴`). `participants: ["agent-room","dot","pickle"]`을 함께 전송하며, 안내 문구와 회의 구분선이 `3자 자동 회의 · 뮤즈 → ⚫ dot → 피클`로 표시됩니다. 릴레이의 `meeting_turns` 상한(10) 안에 들어가도록 3의 배수(최대 9턴)만 제공합니다.
  - 참여자 토글을 바꾸면 선택된 턴 수가 새 참여자 수에 맞게 자동 조정됩니다: 2자→3자 `4→6`, `8→9`, `6→6` / 3자→2자 `3→4`, `9→8`, `12→8`, `6→6`.
- 선택(모드·턴 수·참여자·대상·탭)은 `sessionStorage`에 저장되어 새로고침해도 유지됩니다.
- 턴 수에 따라 안내 문구가 바뀝니다: 3턴 ≈ 약 8분, 4턴 ≈ 약 10분, 6턴 ≈ 약 15분, 8턴 ≈ 약 20분, 9턴 ≈ 약 23분.
- 회의를 시작하면 에이전트 채팅방 탭으로 자동 전환됩니다.

### 📎 자료 첨부 (비서실 지시 탭 입력창)

- 입력창 아래 **`📎 자료 첨부`** 버튼(숨김 `<input type="file">`)으로 문서를 붙여 1회 질문·자동 회의에 함께 보낼 수 있습니다.
- 지원 포맷: **`.txt` · `.md` · `.csv` · `.json` · `.pdf`** (10MB 이하, 1개).
  - 텍스트 계열은 `File.text()`(UTF-8)로 읽고, `.pdf`는 **업로드할 때만** `pdf.js 4.10.38`(cdnjs ESM, dynamic `import()`)을 lazy-load해 모든 페이지의 글자를 추출합니다.
  - 스캔 이미지 PDF처럼 추출 글자가 비어 있으면 `스캔 이미지 PDF는 글자를 추출할 수 없어요. 텍스트가 있는 PDF나 TXT/CSV로 올려 주세요.` 안내를 표시합니다.
- 첨부하면 `📄 파일명 (N,NNN자)` 칩과 `[미리보기]`(토글)·`[×]`(제거) 버튼이 나타나고, 칩 아래에 `비식별 자료만 첨부하세요 (개인·거래처 기밀 제외)` 안내가 붙습니다.
- 전송 시 본문 뒤에 `\n\n---\n[첨부 문서: 파일명]\n{추출 텍스트}` 형식으로 합쳐 기존 `POST /api/muse-chat/send`로 보냅니다.
- 릴레이 상한(`MAX_MESSAGE_LENGTH = 20000자`, ai-office-relay `app/models.py`)을 넘으면 **앞부분만 남기고 잘라** `[... 전체 N자 중 앞 M자만 포함]` 표시를 붙이고, 보내기 전에 경고 문구와 미리보기로 알려 줍니다.
- 파일명·추출 텍스트는 전부 `textContent`로만 그립니다(`innerHTML` 미사용).
- 서비스워커 캐시는 `shell-v4`(새 UI 즉시 반영). PWA는 network-first라 새로고침하면 바로 적용됩니다.

### 자동 회의 표시

- 첫 턴(1턴)은 노란 사용자 말풍선(배지 `1/N`), 이후 턴부터는 릴레이 프롬프트(`[자동 회의 n/m] 주제` + `>` 인용)를 **한 줄 압축 바**로 접어서 표시합니다: `🤝 회의 2/4 · 피클 AI에게 전달 중` (완료되면 `… 답변 도착`). 압축 바를 누르면 인용된 원문을 펼쳐 볼 수 있습니다.
- 모든 회의 메시지에 `n/N` 배지가 붙고, 진행 중에는 상태 줄에 **`다음 답변을 기다려요`** 가 표시됩니다.
- 주제를 표시할 때는 `[자동 회의 n/m] ` 접두사와 끝의 `:`를 떼고 주제 원문만 보여 줍니다.

---

## 로컬 미리보기 (선택)

```bash
cd ai-office-web
python3 -m http.server 5500
```

`http://localhost:5500` 에서 열립니다. 로컬에서 로그인까지 테스트하려면:
- Google OAuth 클라이언트의 Authorized JavaScript origins에 `http://localhost:5500` 추가
- 릴레이의 `ALLOWED_ORIGINS`에 `http://localhost:5500` 추가 (또는 로컬 릴레이 실행)
- `config.js`를 로컬용으로 잠시 바꿨다가 되돌리기 (커밋 주의)

---

## 검증 메모

- JS 구문 검사(`node --check app.js config.js`) 통과.
- DOM 셰임 + 모의 릴레이로 기능 테스트 통과(28건): 설정 안내, Google 로그인/세션(sessionStorage만 사용), 403 안내, 3인 말풍선·ack, 모드·턴 선택·안내문·저장, 2턴 이후 압축 바·접두사 제거·배지, 정리/되돌리기(서버 호출 없음), 401 → 로그인 복귀, 로그아웃, 1회 질문 전송, 새로고침 후 설정 유지, GIS 로드 실패 안내, 참여자 토글(2자 기본/3자 전송·저장), dot 말풍선·대기 배지·릴레이 바·상태 줄, 390px 모바일 CSS 감사, dot 1:1 대상 버튼, **참여자 수에 따른 턴 선택지(2자 4·6·8 / 3자 3·6·9)·자동 조정·전송 `meeting_turns`·저장값 정규화**, **자료 첨부 UI(pdf.js lazy·서비스워커 `shell-v4`), 텍스트 추출·칩·미리보기·전송 형식·전송 후 제거, 20,000자 초과 절단·경고·마커, XSS 텍스트 처리, 제거·미지원/빈 파일 오류·첨부만 전송, PDF 페이지 추출·스캔 PDF 안내**.
- 모바일 390px: CSS 정적 감사로 고정 폭(최대 32px 아바타 등) 외 360px 초과 고정 폭 없음, 긴 텍스트 `overflow-wrap: anywhere`, 헤더·탭·입력창 `min-width: 0`/`flex-wrap` 확인. (샌드박스에 브라우저가 없어 실제 렌더 스크린샷 검증은 배포 후 한 번 확인 권장)
