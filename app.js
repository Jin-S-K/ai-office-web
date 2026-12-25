/* AI Office dashboard — vanilla JS, no build step, no secrets.
 *
 * Security notes:
 *  - The session token lives ONLY in sessionStorage (cleared when the tab closes).
 *  - Any HTTP 401 clears the session and returns to the login screen.
 *  - All user text is rendered with textContent (never innerHTML).
 */
(function () {
  "use strict";

  // ────────────────────────────────────────────────────────── constants
  const POLL_OFFICE_MS = 25000; // 비서실 지시 탭: 25초 폴링
  const POLL_ROOM_MS = 28000;   // 에이전트 채팅방 탭: 28초 피드 동기화
  const MAX_RENDER_OFFICE = 100;
  const MAX_RENDER_ROOM = 150;
  const FEED_LIMIT = 100;       // 서버 피드가 1:1 대화 기록의 진실 원천
  const OPTIMISTIC_TTL_MS = 90000; // 서버 피드에 아직 반영되지 않은 방금 보낸 메시지 유지 시간

  const STORAGE = {
    session: "ai_office_session",
    tab: "ai_office_tab",
    target: "ai_office_target",
    mode: "ai_office_mode",
    turns: "ai_office_turns",
    participants: "ai_office_participants",
    roomClear: "ai_office_room_clear",
  };

  const SPEAKERS = {
    pickle: { key: "pickle", name: "피클 AI", short: "피클", avatar: "🥒", bubbleClass: "bubble pickle", avatarClass: "avatar pickle" },
    muse: { key: "muse", name: "메타 뮤즈", short: "뮤즈", avatar: "🎨", bubbleClass: "bubble muse", avatarClass: "avatar muse" },
    dot: { key: "dot", name: "⚫ dot", short: "dot", avatar: "⚫", bubbleClass: "bubble dot", avatarClass: "avatar dot" },
  };

  const TARGET_SPEAKERS = {
    pickle: SPEAKERS.pickle,
    web: SPEAKERS.muse,
    dot: SPEAKERS.dot,
  };

  const TARGET_CHOICES = ["pickle", "web", "dot"];

  const TARGET_EMPTY_NAMES = {
    pickle: "피클 AI",
    web: "메타 뮤즈",
    dot: "dot",
  };

  const PARTICIPANT_PRESETS = {
    "2way": ["agent-room", "pickle"],
    "3way": ["agent-room", "dot", "pickle"],
  };

  // Relay caps meeting_turns at 10 (ai-office-relay app/models.py MAX_MEETING_TURNS).
  // 2자: 4·6·8턴 (2·3·4 라운드) / 3자: 3·6·9턴 (1·2·3 라운드).
  const TURN_OPTIONS = {
    "2way": [4, 6, 8],
    "3way": [3, 6, 9],
  };
  const DEFAULT_TURNS = { "2way": 4, "3way": 6 };
  const PARTICIPANT_COUNT = { "2way": 2, "3way": 3 };
  const TURN_REMAP = {
    "2way->3way": { 4: 6, 6: 6, 8: 9 },
    "3way->2way": { 3: 4, 6: 6, 9: 8, 12: 8 },
  };
  const TURN_MINUTES = { 3: "약 8분", 4: "약 10분", 6: "약 15분", 8: "약 20분", 9: "약 23분" };

  // ── 자료 첨부 (relay: ai-office-relay app/models.py MAX_MESSAGE_LENGTH = 20000) ──
  const MAX_MESSAGE_CHARS = 20000;
  const ATTACH_EXTENSIONS = ["txt", "md", "csv", "json", "pdf"];
  const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
  const ATTACH_EMPTY_MESSAGE = "파일이 비어 있어요. 내용이 있는 문서를 올려 주세요.";
  const ATTACH_UNSUPPORTED_MESSAGE = "지원하지 않는 형식이에요. TXT·MD·CSV·JSON·PDF만 첨부할 수 있어요.";
  const ATTACH_TOO_BIG_MESSAGE = "파일이 너무 커요. 10MB 이하 파일만 첨부할 수 있어요.";
  const ATTACH_READ_FAILED_MESSAGE = "파일을 읽지 못했어요. 다른 파일로 다시 시도해 주세요.";
  const ATTACH_PDF_EMPTY_MESSAGE =
    "스캔 이미지 PDF는 글자를 추출할 수 없어요. 텍스트가 있는 PDF나 TXT/CSV로 올려 주세요.";
  const ATTACH_PDF_LOAD_FAILED_MESSAGE =
    "PDF 추출 기능을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.";
  const PDFJS_VERSION = "4.10.38";
  // pdf.js is lazy-loaded (dynamic import) only when a .pdf is actually attached.
  const PDFJS_MODULE_URL =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/" + PDFJS_VERSION + "/pdf.min.mjs";
  const PDFJS_WORKER_URL =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/" + PDFJS_VERSION + "/pdf.worker.min.mjs";

  // Matches the relay prompt prefix: "[자동 회의 2/4] 주제"
  const MEETING_PREFIX_RE = /^\[자동\s*회의\s*(\d+)\s*\/\s*(\d+)\]\s*/;

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  }

  // ────────────────────────────────────────────────────────── state
  const state = {
    session: null,
    tab: "office",
    target: "pickle",
    mode: "single",
    turns: 4,
    participants: "2way",
    feed: [],
    optimistic: new Map(),
    lastSyncAt: null,
    syncing: false,
    syncQueued: false,
    sending: false,
    ackedLocal: new Set(),
    ackInFlight: new Set(),
    roomClear: null,
    attachment: null, // { name, text, kind } — 최근 첨부 1개
    attachmentPreview: false,
    attachBusy: false,
    attachBusyName: null,
    attachError: null,
    timers: { office: null, room: null },
    toastTimer: null,
    unauthorizedHandled: false,
  };

  let cfg = {};
  let configOk = false;
  let dom = {};

  // ────────────────────────────────────────────────────────── helpers
  function $(selector) {
    return document.querySelector(selector);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function isPlaceholder(value) {
    if (typeof value !== "string" || !value.trim()) return true;
    return /YOUR[_-]|REPLACE[_-]|CHANGE[_-]?ME|example\.com|xxxx/i.test(value);
  }

  function turnOptionsFor(participants) {
    return TURN_OPTIONS[participants] || TURN_OPTIONS["2way"];
  }

  function defaultTurnsFor(participants) {
    return DEFAULT_TURNS[participants] || DEFAULT_TURNS["2way"];
  }

  /** Keep the selected turn count valid when participants change (4→6, 8→9, 3→4, 9→8, 6→6, 12→8). */
  function adjustTurnsForParticipants(participants, turns) {
    const options = turnOptionsFor(participants);
    if (options.includes(turns)) return turns;
    const map = TURN_REMAP[participants === "3way" ? "2way->3way" : "3way->2way"];
    if (Object.prototype.hasOwnProperty.call(map, turns)) return map[turns];
    return options.reduce(
      (best, option) => (Math.abs(option - turns) < Math.abs(best - turns) ? option : best),
      options[0]
    );
  }

  function relayUrl() {
    return String(cfg.RELAY_URL || "").trim().replace(/\/+$/, "");
  }

  function speakerForSource(source) {
    if (source === "pickle") return SPEAKERS.pickle;
    if (source === "dot") return SPEAKERS.dot;
    return SPEAKERS.muse;
  }

  function speakerForTarget(target) {
    return TARGET_SPEAKERS[target] || SPEAKERS.pickle;
  }

  function recipientLabel(source) {
    if (source === "pickle") return "피클 AI에게";
    if (source === "web") return "메타 뮤즈에게";
    if (source === "dot") return "dot에게";
    return "에이전트에게";
  }

  function formatTime(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    try {
      return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
    } catch (_) {
      return "";
    }
  }

  function formatClock(date) {
    if (!date) return "";
    try {
      return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    } catch (_) {
      return "";
    }
  }

  /** Remove the "[자동 회의 n/m] " prefix and a trailing colon from a topic. */
  function cleanTopic(topic, fallback) {
    let text = (topic || "").trim();
    if (!text && fallback) {
      text = String(fallback).trim().split("\n")[0] || "";
    }
    text = text.replace(MEETING_PREFIX_RE, "");
    text = text.replace(/[:：]\s*$/, "").trim();
    return text || "자동 회의";
  }

  function parseMeetingPrefix(message) {
    const match = MEETING_PREFIX_RE.exec(String(message || ""));
    if (!match) return null;
    return { index: Number(match[1]), max: Number(match[2]), rest: String(message).slice(match[0].length) };
  }

  function isNearBottom(container, threshold = 140) {
    return container.scrollHeight - container.scrollTop - container.clientHeight < threshold;
  }

  function scrollToBottom(container) {
    container.scrollTop = container.scrollHeight;
  }

  function showToast(message, ms = 3200) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      dom.toast.hidden = true;
    }, ms);
  }

  // ────────────────────────────────────────────────────────── session
  function loadSession() {
    try {
      const raw = sessionStorage.getItem(STORAGE.session);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.token !== "string" || !parsed.token) return null;
      if (parsed.expiresAt) {
        const expires = Date.parse(parsed.expiresAt);
        if (!Number.isNaN(expires) && expires <= Date.now()) {
          sessionStorage.removeItem(STORAGE.session);
          return null;
        }
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    try {
      sessionStorage.setItem(STORAGE.session, JSON.stringify(session));
    } catch (_) {}
  }

  function clearSession() {
    state.session = null;
    try {
      sessionStorage.removeItem(STORAGE.session);
    } catch (_) {}
  }

  // ────────────────────────────────────────────────────────── feed merge
  // 서버 피드(id 기준)가 진실 원천이다. 방금 보낸 메시지는 다음 폴링 전까지
  // 서버 피드에 없을 수 있으므로 optimistic 항목을 id 기준으로 중복 없이 합친다.
  function mergeFeed(serverItems) {
    const server = Array.isArray(serverItems) ? serverItems : [];
    const seen = new Set();
    const merged = [];
    for (const item of server) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    const now = Date.now();
    for (const entry of Array.from(state.optimistic.values())) {
      if (!entry || !entry.item || !entry.item.id) continue;
      const id = entry.item.id;
      if (seen.has(id)) {
        // 서버가 같은 id를 돌려줬으면 서버 버전(답장 포함)이 우선이다.
        state.optimistic.delete(id);
        continue;
      }
      if (now - entry.at > OPTIMISTIC_TTL_MS) {
        state.optimistic.delete(id);
        continue;
      }
      seen.add(id);
      merged.push(entry.item);
    }
    return merged;
  }

  function upsertFeedItem(item) {
    if (!item || !item.id) return;
    state.feed = state.feed.filter((entry) => entry.id !== item.id).concat([item]);
    state.optimistic.set(item.id, { item, at: Date.now() });
  }

  // ────────────────────────────────────────────────────────── API
  async function api(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.session && state.session.token) {
      headers["Authorization"] = "Bearer " + state.session.token;
    }
    let body;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(relayUrl() + path, {
        method: options.method || "GET",
        headers,
        body,
        cache: "no-store",
      });
    } catch (_) {
      throw new ApiError(0, "릴레이 서버에 연결하지 못했어요.");
    }
    if (response.status === 401 && !path.startsWith("/api/auth/")) {
      handleUnauthorized();
      throw new ApiError(401, "세션이 만료됐어요. 다시 로그인해 주세요.");
    }
    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }
    if (!response.ok) {
      let detail = data && data.detail;
      if (Array.isArray(detail)) detail = detail.map((d) => d.msg || "").filter(Boolean).join(", ");
      throw new ApiError(response.status, detail || "요청에 실패했어요 (" + response.status + ")");
    }
    return data;
  }

  function handleUnauthorized() {
    if (state.unauthorizedHandled) return;
    state.unauthorizedHandled = true;
    clearSession();
    stopPolling();
    state.feed = [];
    state.optimistic.clear();
    state.roomClear = null;
    clearAttachment();
    showGate("login");
    showLoginError("세션이 만료됐어요. 다시 로그인해 주세요.");
    initGoogleAuth();
    setTimeout(() => { state.unauthorizedHandled = false; }, 1500);
  }

  // ────────────────────────────────────────────────────────── gate views
  function showGate(view) {
    // view: "setup" | "login" | "app"
    if (dom.setupView) dom.setupView.hidden = view !== "setup";
    if (dom.loginView) dom.loginView.hidden = view !== "login";
    if (dom.appView) dom.appView.hidden = view !== "app";
    const isGate = view !== "app";
    if (dom.shell) dom.shell.classList.toggle("is-gate", isGate);
    if (dom.headerEmail) dom.headerEmail.hidden = view !== "app";
    if (dom.logoutBtn) dom.logoutBtn.hidden = view !== "app";
  }

  function showLoginError(message) {
    if (!dom.loginError) return;
    if (!message) {
      dom.loginError.hidden = true;
      dom.loginError.textContent = "";
      return;
    }
    dom.loginError.textContent = message;
    dom.loginError.hidden = false;
  }

  // ────────────────────────────────────────────────────────── Google Identity Services
  let googleInitAttempts = 0;
  let googleInitTimer = null;

  function initGoogleAuth() {
    if (!configOk) return;
    if (googleInitTimer) clearInterval(googleInitTimer);
    googleInitAttempts = 0;
    const tryInit = () => {
      googleInitAttempts += 1;
      const gis = window.google && window.google.accounts && window.google.accounts.id;
      if (gis) {
        clearInterval(googleInitTimer);
        googleInitTimer = null;
        try {
          if (dom.googleBtn) dom.googleBtn.replaceChildren();
          window.google.accounts.id.initialize({
            client_id: cfg.GOOGLE_CLIENT_ID,
            callback: onGoogleCredential,
            auto_select: false,
            cancel_on_tap_outside: true,
            ux_mode: "popup",
          });
          if (dom.googleBtn) {
            window.google.accounts.id.renderButton(dom.googleBtn, {
              theme: "outline",
              size: "large",
              shape: "pill",
              text: "signin_with",
              locale: "ko",
            });
          }
        } catch (error) {
          showLoginError("Google 로그인을 초기화하지 못했어요. GOOGLE_CLIENT_ID를 확인해 주세요.");
        }
      } else if (googleInitAttempts > 80) {
        clearInterval(googleInitTimer);
        googleInitTimer = null;
        showLoginError("Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.");
      }
    };
    googleInitTimer = setInterval(tryInit, 100);
    tryInit();
  }

  async function onGoogleCredential(response) {
    showLoginError("");
    if (!response || !response.credential) {
      showLoginError("Google 로그인 응답이 비어 있어요. 다시 시도해 주세요.");
      return;
    }
    try {
      const data = await api("/api/auth/google", {
        method: "POST",
        body: { id_token: response.credential },
      });
      if (!data || !data.token) {
        showLoginError("로그인 응답에 세션 토큰이 없어요.");
        return;
      }
      saveSession({ token: data.token, email: data.email || "", expiresAt: data.expires_at || null });
      enterApp();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 403) {
          showLoginError("이 Google 계정으로는 로그인할 수 없어요. 허용된 이메일인지 확인해 주세요.");
        } else if (error.status === 503) {
          showLoginError("릴레이 서버에 Google 로그인이 아직 설정되지 않았어요 (GOOGLE_CLIENT_ID).");
        } else if (error.status === 401) {
          showLoginError("Google 인증에 실패했어요. 다시 시도해 주세요.");
        } else if (error.status === 0) {
          showLoginError("릴레이 서버에 연결하지 못했어요. RELAY_URL을 확인해 주세요.");
        } else {
          showLoginError(error.message || "로그인에 실패했어요.");
        }
      } else {
        showLoginError("로그인 중 문제가 생겼어요. 다시 시도해 주세요.");
      }
    }
  }

  // ────────────────────────────────────────────────────────── preferences
  function loadPrefs() {
    const tab = sessionStorage.getItem(STORAGE.tab);
    state.tab = tab === "room" ? "room" : "office";
    const target = sessionStorage.getItem(STORAGE.target);
    state.target = TARGET_CHOICES.includes(target) ? target : "pickle";
    const mode = sessionStorage.getItem(STORAGE.mode);
    state.mode = mode === "meeting" ? "meeting" : "single";
    const participants = sessionStorage.getItem(STORAGE.participants);
    state.participants = participants === "3way" ? "3way" : "2way";
    const storedTurns = sessionStorage.getItem(STORAGE.turns);
    if (storedTurns === null || storedTurns === "") {
      state.turns = defaultTurnsFor(state.participants);
    } else {
      const turns = Number(storedTurns);
      state.turns = Number.isFinite(turns)
        ? adjustTurnsForParticipants(state.participants, turns)
        : defaultTurnsFor(state.participants);
    }

    try {
      const raw = sessionStorage.getItem(STORAGE.roomClear);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.snapshot && typeof parsed.snapshot === "object") {
          state.roomClear = parsed;
        }
      }
    } catch (_) {
      state.roomClear = null;
    }
  }

  function savePref(key, value) {
    try {
      sessionStorage.setItem(key, String(value));
    } catch (_) {}
  }

  // ────────────────────────────────────────────────────────── enter app
  function enterApp() {
    showGate("app");
    showLoginError("");
    if (dom.headerEmail) dom.headerEmail.textContent = state.session ? state.session.email : "";
    loadPrefs();
    state.feed = [];
    state.optimistic.clear();
    state.ackedLocal = new Set();
    state.ackInFlight = new Set();
    applyPreferencesToUi();
    applyTabToUi();
    startPolling();
    syncFeed();
  }

  function startPolling() {
    stopPolling();
    state.timers.office = setInterval(() => {
      if (state.tab === "office" && !document.hidden) syncFeed();
    }, POLL_OFFICE_MS);
    state.timers.room = setInterval(() => {
      if (state.tab === "room" && !document.hidden) syncFeed();
    }, POLL_ROOM_MS);
  }

  function stopPolling() {
    if (state.timers.office) clearInterval(state.timers.office);
    if (state.timers.room) clearInterval(state.timers.room);
    state.timers.office = null;
    state.timers.room = null;
  }

  // ────────────────────────────────────────────────────────── preferences UI
  function applyPreferencesToUi() {
    // Target selector
    document.querySelectorAll("#target-select .seg-btn").forEach((btn) => {
      const active = btn.dataset.target === state.target;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.disabled = state.mode === "meeting";
    });
    // Mode toggle
    document.querySelectorAll("#mode-toggle .seg-btn").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.mode === state.mode ? "true" : "false");
    });
    // Turn pills (options depend on 2자/3자 participants)
    if (dom.turnPills) dom.turnPills.hidden = state.mode !== "meeting";
    renderTurnPills();
    // Participant toggle (2-way / 3-way with dot)
    if (dom.participantToggle) dom.participantToggle.hidden = state.mode !== "meeting";
    document.querySelectorAll("#participant-toggle .participant-btn").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.participants === state.participants ? "true" : "false");
    });
    updateHelperText();
    updateTargetBadges();
    if (dom.officeInput) {
      if (state.mode === "meeting") {
        dom.officeInput.placeholder = "회의 안건을 입력하세요… (예: 신제품 출시 홍보 전략)";
      } else if (state.target === "pickle") {
        dom.officeInput.placeholder = "피클 AI에게 물어볼 내용을 입력하세요…";
      } else if (state.target === "dot") {
        dom.officeInput.placeholder = "dot에게 물어볼 내용을 입력하세요…";
      } else {
        dom.officeInput.placeholder = "메타 뮤즈에게 물어볼 내용을 입력하세요…";
      }
    }
  }

  function renderTurnPills() {
    if (!dom.turnPills) return;
    const options = turnOptionsFor(state.participants);
    const modeKey = state.participants + ":" + options.join(",");
    if (dom.turnPills.getAttribute("data-mode-key") !== modeKey) {
      const count = PARTICIPANT_COUNT[state.participants] || 2;
      dom.turnPills.replaceChildren();
      options.forEach((turns) => {
        const btn = document.createElement("button");
        btn.setAttribute("type", "button");
        btn.setAttribute("class", "pill-btn");
        btn.setAttribute("data-turns", String(turns));
        btn.textContent = turns + "턴";
        btn.setAttribute("aria-label", turns + "턴 (" + turns / count + "라운드)");
        btn.setAttribute("aria-pressed", "false");
        btn.addEventListener("click", () => {
          const next = Number(btn.dataset.turns);
          if (!turnOptionsFor(state.participants).includes(next)) return;
          state.turns = next;
          savePref(STORAGE.turns, state.turns);
          applyPreferencesToUi();
        });
        dom.turnPills.appendChild(btn);
      });
      dom.turnPills.setAttribute("data-mode-key", modeKey);
      dom.turnPills.setAttribute(
        "aria-label",
        state.participants === "3way"
          ? "3자 회의 턴 수 (1~3라운드)"
          : "회의 턴 수 (2~4라운드)"
      );
    }
    dom.turnPills.querySelectorAll(".pill-btn").forEach((btn) => {
      btn.setAttribute("aria-pressed", Number(btn.dataset.turns) === state.turns ? "true" : "false");
    });
  }

  function updateHelperText() {
    if (!dom.helperText) return;
    if (state.mode === "meeting") {
      const minutes = TURN_MINUTES[state.turns] || "";
      if (state.participants === "3way") {
        dom.helperText.textContent =
          "🤝 3자 자동 회의 " + state.turns + "턴 · " + minutes + " 예상 · 메타 뮤즈 → ⚫ dot → 피클 AI 순으로 답해요. " +
          state.turns + "번째 턴이 끝나면 자동으로 멈춰요.";
      } else {
        dom.helperText.textContent =
          "🤝 자동 회의 " + state.turns + "턴 · " + minutes + " 예상 · 메타 뮤즈 ↔ 피클 AI가 번갈아 답해요. " +
          state.turns + "번째 턴이 끝나면 자동으로 멈춰요.";
      }
    } else if (state.target === "pickle") {
      dom.helperText.textContent = "💬 1회 질문 · 피클 AI에게 전달해요. 피클 AI는 5분마다 확인하고 답장해요 (25초마다 자동 확인).";
    } else if (state.target === "dot") {
      dom.helperText.textContent = "💬 1회 질문 · dot에게 전달해요. dot은 MCP로 메시지를 받아 답장해요 (25초마다 자동 확인).";
    } else {
      dom.helperText.textContent = "💬 1회 질문 · 메타 뮤즈에게 전달해요. 메타 뮤즈는 60초마다 확인하고 답장해요 (25초마다 자동 확인).";
    }
  }

  function applyTabToUi() {
    const isOffice = state.tab === "office";
    if (dom.tabOffice) dom.tabOffice.setAttribute("aria-selected", isOffice ? "true" : "false");
    if (dom.tabRoom) dom.tabRoom.setAttribute("aria-selected", isOffice ? "false" : "true");
    if (dom.panelOffice) dom.panelOffice.hidden = !isOffice;
    if (dom.panelRoom) dom.panelRoom.hidden = isOffice;
    renderActiveTab();
  }

  function setTab(tab) {
    if (tab !== "office" && tab !== "room") return;
    if (state.tab === tab) {
      syncFeed();
      return;
    }
    state.tab = tab;
    savePref(STORAGE.tab, tab);
    applyTabToUi();
    syncFeed();
  }

  // ────────────────────────────────────────────────────────── sync
  async function syncFeed() {
    if (!state.session) return;
    if (state.syncing) {
      state.syncQueued = true;
      return;
    }
    state.syncing = true;
    try {
      const data = await api("/api/agent-chat/feed?limit=" + FEED_LIMIT);
      state.feed = mergeFeed(data && data.items);
      state.lastSyncAt = new Date();
      setConnection(true);
      renderActiveTab();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        // handleUnauthorized already ran inside api()
      } else {
        setConnection(false, error && error.message);
      }
    } finally {
      state.syncing = false;
      if (state.syncQueued) {
        state.syncQueued = false;
        syncFeed();
      }
    }
  }

  function setConnection(ok, detail) {
    if (dom.connDot) dom.connDot.className = "conn-dot " + (ok ? "ok" : "err");
    if (dom.connText) dom.connText.textContent = ok ? "연결됨" : "연결이 불안정해요" + (detail ? " · " + detail : "");
    if (dom.lastSync) dom.lastSync.textContent = state.lastSyncAt ? "마지막 확인 " + formatClock(state.lastSyncAt) : "";
  }

  function renderActiveTab() {
    updateTargetBadges();
    if (state.tab === "office") renderOffice();
    else renderRoom();
  }

  function updateTargetBadges() {
    // 1:1 대상별로 아직 답장을 기다리는(pending) 항목 수를 버튼에 작게 표시한다.
    const counts = { pickle: 0, web: 0, dot: 0 };
    for (const item of state.feed) {
      if (!item || item.meeting_id) continue;
      if (item.status === "pending" && Object.prototype.hasOwnProperty.call(counts, item.source)) {
        counts[item.source] += 1;
      }
    }
    document.querySelectorAll("#target-select .seg-btn").forEach((btn) => {
      const n = counts[btn.dataset.target] || 0;
      btn.setAttribute("data-pending", String(n));
    });
  }

  // ────────────────────────────────────────────────────────── office thread
  function renderOffice() {
    if (!dom.officeThread) return;
    const thread = dom.officeThread;
    updateTargetBadges();
    const wasNearBottom = isNearBottom(thread);
    const items = state.feed
      .filter((item) => !item.meeting_id && item.source === state.target)
      .slice(-MAX_RENDER_OFFICE);

    thread.replaceChildren();
    if (!items.length) {
      const targetSpeaker = speakerForTarget(state.target);
      const empty = el("div", "empty-state");
      empty.appendChild(el("div", "empty-emoji", targetSpeaker.avatar));
      empty.appendChild(el("div", "", (TARGET_EMPTY_NAMES[state.target] || "피클 AI") + "에게 첫 질문을 보내 보세요."));
      empty.appendChild(el("div", "empty-sub", "아래 입력창에 내용을 적고 보내기를 누르면 돼요."));
      thread.appendChild(empty);
      return;
    }

    for (const item of items) {
      appendUserBubble(thread, item.message, {
        time: item.created_at,
        recipient: recipientLabel(item.source),
      });
      const speaker = speakerForSource(item.source);
      if (item.status === "done" && item.reply) {
        appendAiBubble(thread, speaker, item.reply, {
          time: item.replied_at,
          pendingHint:
            item.source === "pickle"
              ? "피클 AI는 5분마다 확인해요"
              : item.source === "dot"
              ? "dot은 MCP로 메시지를 받아 답장해요"
              : "메타 뮤즈는 60초마다 확인해요",
        });
      } else {
        appendPendingBubble(thread, speaker, null, {
          hint:
            item.source === "pickle"
              ? "피클 AI가 5분 안에 확인해요"
              : item.source === "dot"
              ? "dot이 확인하고 답장해요"
              : "메타 뮤즈가 60초 안에 답해요",
        });
      }
    }

    if (wasNearBottom) scrollToBottom(thread);
    // 화면에 실제로 표시된 완료 항목을 즉시 ack 한다.
    ackRenderedDoneItems(items);
  }

  function ackRenderedDoneItems(items) {
    if (state.tab !== "office" || !state.session) return;
    const ids = items
      .filter(
        (item) =>
          item.status === "done" &&
          item.reply &&
          !item.acked &&
          !state.ackedLocal.has(item.id) &&
          !state.ackInFlight.has(item.id)
      )
      .map((item) => item.id);
    if (!ids.length) return;
    ids.forEach((id) => state.ackInFlight.add(id));
    api("/api/muse-chat/ack", { method: "POST", body: { ids } })
      .then(() => {
        ids.forEach((id) => {
          state.ackedLocal.add(id);
          const target = state.feed.find((entry) => entry.id === id);
          if (target) target.acked = true;
        });
      })
      .catch(() => {})
      .finally(() => {
        ids.forEach((id) => state.ackInFlight.delete(id));
      });
  }

  // ────────────────────────────────────────────────────────── room thread
  function isHiddenByClear(item) {
    if (!state.roomClear || !state.roomClear.snapshot) return false;
    const snapshot = state.roomClear.snapshot;
    return Object.prototype.hasOwnProperty.call(snapshot, item.id) && snapshot[item.id] === item.status;
  }

  function visibleRoomItems() {
    return state.feed.filter((item) => !isHiddenByClear(item));
  }

  function renderRoom() {
    if (!dom.roomThread) return;
    const thread = dom.roomThread;
    const wasNearBottom = isNearBottom(thread);

    thread.replaceChildren();
    const items = visibleRoomItems().slice(-MAX_RENDER_ROOM);

    if (!items.length) {
      const empty = el("div", "empty-state");
      empty.appendChild(el("div", "empty-emoji", "💬"));
      empty.appendChild(el("div", "", state.roomClear ? "이전 대화를 정리했어요. 새 메시지가 오면 여기에 나타나요." : "아직 대화가 없어요."));
      empty.appendChild(el("div", "empty-sub", "'비서실 지시' 탭에서 메시지를 보내거나 자동 회의를 시작해 보세요."));
      thread.appendChild(empty);
    } else {
      let lastMeetingId = null;
      for (const item of items) {
        if (item.meeting_id) {
          if (item.meeting_id !== lastMeetingId) {
            lastMeetingId = item.meeting_id;
            thread.appendChild(buildMeetingDivider(item));
          }
          appendMeetingItem(thread, item);
        } else {
          appendDirectRoomItem(thread, item);
        }
      }
    }

    if (wasNearBottom) scrollToBottom(thread);
    updateRoomStatus();
    updateClearButton();
  }

  function appendDirectRoomItem(thread, item) {
    appendUserBubble(thread, item.message, {
      time: item.created_at,
      recipient: recipientLabel(item.source),
    });
    const speaker = speakerForSource(item.source);
    if (item.status === "done" && item.reply) {
      appendAiBubble(thread, speaker, item.reply, { time: item.replied_at });
    } else {
      appendPendingBubble(thread, speaker, null);
    }
  }

  function appendMeetingItem(thread, item) {
    const speaker = speakerForSource(item.source);
    const badge = item.turn_index + "/" + item.max_turns;

    if (Number(item.turn_index) <= 1) {
      // Turn 1: the user's original instruction (yellow, right).
      appendUserBubble(thread, item.message, {
        time: item.created_at,
        badge: badge,
        recipient: "자동 회의 시작",
      });
    } else {
      // Turn 2 onward: relay prompt + quoted reply is collapsed into a compact bar.
      thread.appendChild(buildRelayBar(item, speaker));
    }

    if (item.status === "done" && item.reply) {
      appendAiBubble(thread, speaker, item.reply, { time: item.replied_at, badge: badge });
    } else {
      appendPendingBubble(thread, speaker, badge);
    }
  }

  function buildMeetingDivider(item) {
    const divider = el("div", "meeting-divider");
    const topic = cleanTopic(item.topic, item.message);
    const participants = Array.isArray(item.participants) ? item.participants : [];
    const isThreeWay = participants.includes("dot");
    const label = isThreeWay
      ? "🤝 3자 자동 회의 · " + item.max_turns + "턴 · 뮤즈 → ⚫ dot → 피클 · 주제: " + topic
      : "🤝 자동 회의 · " + item.max_turns + "턴 · 주제: " + topic;
    divider.appendChild(el("span", "meeting-divider-text", label));
    return divider;
  }

  function buildRelayBar(item, speaker) {
    const badge = item.turn_index + "/" + item.max_turns;
    const pending = item.status !== "done";
    const details = el("details", "relay-bar");

    const summary = el("summary", "relay-summary");
    summary.appendChild(el("span", "relay-icon", "🤝"));
    const text =
      "회의 " + badge + " · " + speaker.name + (pending ? "에게 전달 중" : " 답변 도착");
    summary.appendChild(el("span", "relay-text", text));
    summary.appendChild(el("span", "turn-badge small", badge));
    details.appendChild(summary);

    const prompt = el("pre", "relay-prompt", item.message);
    details.appendChild(prompt);
    return details;
  }

  function appendUserBubble(thread, text, options = {}) {
    const row = el("div", "msg-row user");
    const col = el("div", "msg-col");

    const meta = el("div", "msg-meta");
    meta.appendChild(el("span", "speaker-name", "나"));
    if (options.recipient) meta.appendChild(el("span", "recipient-tag", options.recipient));
    if (options.badge) meta.appendChild(el("span", "turn-badge", options.badge));
    if (options.time) meta.appendChild(el("span", "msg-time", formatTime(options.time)));
    col.appendChild(meta);

    col.appendChild(el("div", "bubble user", text));
    row.appendChild(col);
    thread.appendChild(row);
    return row;
  }

  function appendAiBubble(thread, speaker, text, options = {}) {
    const row = el("div", "msg-row ai " + speaker.key);
    row.appendChild(el("div", speaker.avatarClass, speaker.avatar));

    const col = el("div", "msg-col");
    const meta = el("div", "msg-meta");
    meta.appendChild(el("span", "speaker-name", speaker.name));
    if (options.badge) meta.appendChild(el("span", "turn-badge", options.badge));
    if (options.time) meta.appendChild(el("span", "msg-time", formatTime(options.time)));
    col.appendChild(meta);

    col.appendChild(el("div", speaker.bubbleClass, text));
    row.appendChild(col);
    thread.appendChild(row);
    return row;
  }

  function appendPendingBubble(thread, speaker, badge, options = {}) {
    const row = el("div", "msg-row ai " + speaker.key);
    row.appendChild(el("div", speaker.avatarClass, speaker.avatar));

    const col = el("div", "msg-col");
    const meta = el("div", "msg-meta");
    meta.appendChild(el("span", "speaker-name", speaker.name));
    if (badge) meta.appendChild(el("span", "turn-badge", badge));
    col.appendChild(meta);

    const bubble = el("div", speaker.bubbleClass + " pending-bubble");
    const defaultHint = speaker.key === "dot" ? "dot 답변을 기다려요" : "답변 작성 중";
    bubble.appendChild(el("span", "pending-label", options.hint || defaultHint));
    const dots = el("span", "typing-dots");
    dots.appendChild(el("span", ""));
    dots.appendChild(el("span", ""));
    dots.appendChild(el("span", ""));
    bubble.appendChild(dots);
    col.appendChild(bubble);

    row.appendChild(col);
    thread.appendChild(row);
    return row;
  }

  function updateRoomStatus() {
    if (!dom.roomStatus) return;
    const visible = visibleRoomItems();
    const pending = visible.filter((item) => item.status === "pending");
    if (pending.length > 0) {
      if (pending.some((item) => item.source === "dot")) {
        dom.roomStatus.textContent = "⚫ dot 답변을 기다려요";
        dom.roomStatusDot.className = "status-dot waiting dot";
      } else {
        dom.roomStatus.textContent = "다음 답변을 기다려요";
        dom.roomStatusDot.className = "status-dot waiting";
      }
    } else if (visible.length > 0) {
      dom.roomStatus.textContent = "모든 답변이 도착했어요";
      dom.roomStatusDot.className = "status-dot idle";
    } else {
      dom.roomStatus.textContent = "새 메시지를 기다리는 중";
      dom.roomStatusDot.className = "status-dot idle";
    }
  }

  function updateClearButton() {
    if (!dom.roomClearBtn) return;
    const cleared = !!state.roomClear;
    dom.roomClearBtn.textContent = cleared ? "↩️ 되돌리기" : "🧹 정리";
    dom.roomClearBtn.setAttribute("aria-pressed", cleared ? "true" : "false");
  }

  function clearRoomView() {
    // UI-only: snapshot what is currently shown so it can be hidden/restored
    // without touching any server data.
    const snapshot = {};
    state.feed.forEach((item) => {
      snapshot[item.id] = item.status;
    });
    state.roomClear = { at: new Date().toISOString(), snapshot };
    try {
      sessionStorage.setItem(STORAGE.roomClear, JSON.stringify(state.roomClear));
    } catch (_) {}
    renderRoom();
    showToast("화면만 정리했어요. 서버 데이터는 그대로예요.");
  }

  function undoClearRoomView() {
    state.roomClear = null;
    try {
      sessionStorage.removeItem(STORAGE.roomClear);
    } catch (_) {}
    renderRoom();
    if (dom.roomThread) scrollToBottom(dom.roomThread);
  }

  // ────────────────────────────────────────────────────────── attachments
  function formatCount(value) {
    const number = Number(value) || 0;
    try {
      return number.toLocaleString("ko-KR");
    } catch (_) {
      return String(number);
    }
  }

  function truncationMarker(total, included) {
    return "[... 전체 " + formatCount(total) + "자 중 앞 " + formatCount(included) + "자만 포함]";
  }

  /** Combine typed text + attachment into the message body, cutting the tail to fit
   *  the relay cap (20,000 chars) and marking the cut. Pure: no DOM access. */
  function composeOutgoingMessage(text, attachment, limit) {
    const cap = limit || MAX_MESSAGE_CHARS;
    const base = String(text || "").trim();
    const hasAttachment = !!(attachment && typeof attachment.text === "string");
    const attachmentText = hasAttachment ? attachment.text : "";
    const header = hasAttachment ? "---\n[첨부 문서: " + attachment.name + "]\n" : "";
    const full = hasAttachment
      ? (base ? base + "\n\n" + header : header) + attachmentText
      : base;
    const total = full.length;
    const prefixLength = full.length - attachmentText.length;
    if (total <= cap) {
      return { body: full, truncated: false, total, included: total, prefixLength, attachmentText };
    }
    let included = Math.max(0, cap - 60);
    for (let i = 0; i < 6; i++) {
      const next = Math.max(0, cap - ("\n" + truncationMarker(total, included)).length);
      if (next === included) break;
      included = next;
    }
    let head = full.slice(0, included);
    if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
    let body = head + "\n" + truncationMarker(total, head.length);
    if (body.length > cap) {
      head = head.slice(0, Math.max(0, head.length - (body.length - cap)));
      body = head + "\n" + truncationMarker(total, head.length);
    }
    return {
      body,
      truncated: true,
      total,
      included: head.length,
      prefixLength,
      attachmentText,
    };
  }

  /** What the preview shows for the attachment: extracted text, cut + marker if needed. */
  function attachmentPreviewText(composed) {
    if (!composed) return "";
    if (!composed.truncated) return composed.attachmentText;
    if (composed.included < composed.prefixLength) {
      return "(메시지가 너무 길어 첨부 내용은 포함되지 않아요)";
    }
    return composed.body.slice(composed.prefixLength);
  }

  function attachmentExt(name) {
    const match = /\.([A-Za-z0-9]+)\s*$/.exec(String(name || ""));
    return match ? match[1].toLowerCase() : "";
  }

  function safeAttachmentName(name) {
    const base = String(name || "").split(/[\\/]/).pop() || "";
    const cleaned = base.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200);
    return cleaned || "첨부파일";
  }

  let pdfjsLoadPromise = null;

  /** Lazy-load pdf.js (ESM from cdnjs) only when a PDF is actually attached. */
  function loadPdfJs() {
    if (typeof window !== "undefined" && window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsLoadPromise) return pdfjsLoadPromise;
    pdfjsLoadPromise = import(PDFJS_MODULE_URL)
      .then((mod) => {
        const lib = mod && typeof mod.getDocument === "function" ? mod : mod && mod.default ? mod.default : null;
        if (!lib || typeof lib.getDocument !== "function") throw new Error("pdfjs_unavailable");
        if (lib.GlobalWorkerOptions) lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        if (typeof window !== "undefined") window.pdfjsLib = lib;
        return lib;
      })
      .catch(() => {
        pdfjsLoadPromise = null;
        throw new Error(ATTACH_PDF_LOAD_FAILED_MESSAGE);
      });
    return pdfjsLoadPromise;
  }

  function pdfItemsToText(items) {
    const parts = [];
    for (const item of items || []) {
      if (!item || typeof item.str !== "string") continue;
      if (item.str) parts.push(item.str);
      if (item.hasEOL) parts.push("\n");
      else if (item.str && !/\s$/.test(item.str)) parts.push(" ");
    }
    return parts
      .join("")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function extractPdfText(file) {
    const lib = await loadPdfJs();
    let buffer;
    try {
      buffer = await file.arrayBuffer();
    } catch (_) {
      throw new Error(ATTACH_READ_FAILED_MESSAGE);
    }
    let doc;
    try {
      doc = await lib.getDocument({ data: buffer }).promise;
    } catch (error) {
      if (error && error.name === "PasswordException") {
        throw new Error("암호가 걸린 PDF는 첨부할 수 없어요. 암호를 푼 PDF로 올려 주세요.");
      }
      throw new Error("PDF를 읽지 못했어요. 손상된 파일이 아닌지 확인해 주세요.");
    }
    const pageTexts = [];
    try {
      for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
        const page = await doc.getPage(pageNo);
        const content = await page.getTextContent();
        const pageText = pdfItemsToText(content && content.items);
        if (pageText) pageTexts.push(pageText);
      }
    } finally {
      if (doc && typeof doc.destroy === "function") {
        try {
          await doc.destroy();
        } catch (_) {}
      }
    }
    const text = pageTexts.join("\n\n").trim();
    if (!text) throw new Error(ATTACH_PDF_EMPTY_MESSAGE);
    return text;
  }

  async function readAttachmentFile(file) {
    if (!file) throw new Error(ATTACH_READ_FAILED_MESSAGE);
    const name = safeAttachmentName(file.name);
    const ext = attachmentExt(name);
    if (!ATTACH_EXTENSIONS.includes(ext)) throw new Error(ATTACH_UNSUPPORTED_MESSAGE);
    if (typeof file.size === "number" && file.size > ATTACH_MAX_BYTES) {
      throw new Error(ATTACH_TOO_BIG_MESSAGE);
    }
    if (ext === "pdf") {
      const text = await extractPdfText(file);
      return { name, text, kind: "pdf" };
    }
    let raw;
    try {
      raw = await file.text();
    } catch (_) {
      throw new Error(ATTACH_READ_FAILED_MESSAGE);
    }
    const text = String(raw == null ? "" : raw)
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .trim();
    if (!text) throw new Error(ATTACH_EMPTY_MESSAGE);
    return { name, text, kind: "text" };
  }

  function buildAttachChip(attachment) {
    const chip = el("div", "attach-chip");
    // Filename goes through textContent only (never innerHTML).
    chip.appendChild(
      el(
        "span",
        "attach-chip-label",
        "📄 " + attachment.name + " (" + formatCount(attachment.text.length) + "자)"
      )
    );

    const previewBtn = el(
      "button",
      "ghost-btn attach-chip-btn attach-preview-btn",
      state.attachmentPreview ? "숨기기" : "미리보기"
    );
    previewBtn.setAttribute("type", "button");
    previewBtn.setAttribute("aria-expanded", state.attachmentPreview ? "true" : "false");
    previewBtn.setAttribute("aria-label", attachment.name + " 미리보기");
    previewBtn.addEventListener("click", () => {
      state.attachmentPreview = !state.attachmentPreview;
      renderAttachment();
    });
    chip.appendChild(previewBtn);

    const removeBtn = el("button", "ghost-btn attach-chip-btn attach-remove-btn", "×");
    removeBtn.setAttribute("type", "button");
    removeBtn.setAttribute("aria-label", "첨부 제거");
    removeBtn.addEventListener("click", () => {
      clearAttachment();
      showToast("첨부를 제거했어요.");
    });
    chip.appendChild(removeBtn);
    return chip;
  }

  function renderAttachment() {
    const attachment = state.attachment;
    if (dom.attachBar) dom.attachBar.hidden = !attachment;
    if (dom.attachBtn) dom.attachBtn.disabled = state.attachBusy;
    if (dom.attachStatus) {
      if (state.attachBusy) {
        dom.attachStatus.textContent = "📄 " + (state.attachBusyName || "파일") + " 읽는 중…";
      } else if (state.attachError) {
        dom.attachStatus.textContent = "⚠️ " + state.attachError;
      } else {
        dom.attachStatus.textContent = "";
      }
    }
    if (dom.attachChip) {
      dom.attachChip.replaceChildren();
      if (attachment) dom.attachChip.appendChild(buildAttachChip(attachment));
    }
    renderAttachmentSendState();
  }

  function renderAttachmentSendState() {
    const attachment = state.attachment;
    if (!attachment) {
      if (dom.attachWarning) {
        dom.attachWarning.hidden = true;
        dom.attachWarning.textContent = "";
      }
      if (dom.attachPreview) {
        dom.attachPreview.hidden = true;
        dom.attachPreview.textContent = "";
      }
      return;
    }
    const typed = dom.officeInput ? dom.officeInput.value : "";
    const composed = composeOutgoingMessage(typed, attachment, MAX_MESSAGE_CHARS);
    if (dom.attachWarning) {
      if (composed.truncated) {
        dom.attachWarning.textContent =
          "⚠️ 전체 " + formatCount(composed.total) + "자로 한도(" + formatCount(MAX_MESSAGE_CHARS) +
          "자)를 넘어요. 보낼 때 앞 " + formatCount(composed.included) +
          "자만 포함되고 나머지는 잘려요.";
        dom.attachWarning.hidden = false;
      } else {
        dom.attachWarning.hidden = true;
        dom.attachWarning.textContent = "";
      }
    }
    if (dom.attachPreview) {
      if (state.attachmentPreview) {
        dom.attachPreview.textContent = attachmentPreviewText(composed);
        dom.attachPreview.hidden = false;
      } else {
        dom.attachPreview.hidden = true;
        dom.attachPreview.textContent = "";
      }
    }
  }

  function clearAttachment() {
    state.attachment = null;
    state.attachmentPreview = false;
    state.attachError = null;
    state.attachBusyName = null;
    renderAttachment();
  }

  function onAttachButtonClick() {
    if (state.attachBusy || !dom.attachInput) return;
    dom.attachInput.value = "";
    dom.attachInput.click();
  }

  async function onAttachFileChosen() {
    const input = dom.attachInput;
    const file = input && input.files && input.files[0];
    if (!file || state.attachBusy) return;
    state.attachBusy = true;
    state.attachError = null;
    state.attachPreview = false;
    state.attachBusyName = safeAttachmentName(file.name);
    input.value = "";
    renderAttachment();
    try {
      const attachment = await readAttachmentFile(file);
      state.attachment = attachment;
      state.attachError = null;
      showToast("📎 " + attachment.name + " (" + formatCount(attachment.text.length) + "자) 첨부 완료");
    } catch (error) {
      state.attachError = error && error.message ? error.message : ATTACH_READ_FAILED_MESSAGE;
      showToast(state.attachError, 5000);
    } finally {
      state.attachBusy = false;
      state.attachBusyName = null;
      renderAttachment();
    }
  }

  // ────────────────────────────────────────────────────────── sending
  async function sendOfficeMessage() {
    if (!state.session || state.sending) return;
    if (state.attachBusy) {
      showToast("첨부 파일을 읽는 중이에요. 잠시 후 다시 보내 주세요.");
      return;
    }
    const input = dom.officeInput;
    if (!input) return;
    const text = input.value.trim();
    const attachment = state.attachment;
    if (!text && !attachment) {
      input.focus();
      return;
    }

    const composed = composeOutgoingMessage(text, attachment, MAX_MESSAGE_CHARS);
    if (!composed.body.trim()) {
      input.focus();
      return;
    }
    const truncatedNote = composed.truncated
      ? " ⚠️ 한도(" + formatCount(MAX_MESSAGE_CHARS) + "자)를 넘어 앞 " + formatCount(composed.included) +
        "자만 포함했어요 (전체 " + formatCount(composed.total) + "자)."
      : "";

    const isMeeting = state.mode === "meeting";
    const isThreeWay = isMeeting && state.participants === "3way";
    const payload = {
      message: composed.body,
      source: isMeeting ? "agent-room" : state.target,
      meeting_turns: isMeeting ? state.turns : 1,
    };
    if (isThreeWay) {
      payload.participants = PARTICIPANT_PRESETS["3way"].slice();
    }

    state.sending = true;
    if (dom.officeSend) dom.officeSend.disabled = true;
    try {
      const data = await api("/api/muse-chat/send", { method: "POST", body: payload });
      input.value = "";
      autoResizeInput();
      if (attachment) clearAttachment();
      if (data && data.item) {
        // Optimistic insert so the bubble appears immediately; the next feed
        // poll merges by id and replaces it with the server version.
        upsertFeedItem(data.item);
      }
      if (isMeeting) {
        showToast(
          (isThreeWay ? "🤝 3자 " : "🤝 ") + state.turns +
            "턴 자동 회의를 시작했어요. 에이전트 채팅방에서 진행 상황을 확인하세요." + truncatedNote,
          composed.truncated ? 6000 : 3200
        );
        state.tab = "room";
        savePref(STORAGE.tab, "room");
        applyTabToUi();
      } else {
        renderOffice();
        if (dom.officeThread) scrollToBottom(dom.officeThread);
        if (composed.truncated) showToast(truncatedNote.trim(), 6000);
      }
      await syncFeed();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        showToast(error && error.message ? error.message : "메시지를 보내지 못했어요.");
      }
    } finally {
      state.sending = false;
      if (dom.officeSend) dom.officeSend.disabled = false;
      input.focus();
    }
  }

  function autoResizeInput() {
    const input = dom.officeInput;
    if (!input) return;
    input.style.height = "auto";
    const next = Math.min(input.scrollHeight, 120);
    input.style.height = Math.max(next, 44) + "px";
  }

  // ────────────────────────────────────────────────────────── events
  function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });

    document.querySelectorAll("#target-select .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.mode === "meeting" || btn.disabled) return;
        const next = btn.dataset.target;
        state.target = TARGET_CHOICES.includes(next) ? next : "pickle";
        savePref(STORAGE.target, state.target);
        applyPreferencesToUi();
        renderOffice();
      });
    });

    document.querySelectorAll("#mode-toggle .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mode = btn.dataset.mode === "meeting" ? "meeting" : "single";
        savePref(STORAGE.mode, state.mode);
        applyPreferencesToUi();
      });
    });

    document.querySelectorAll("#participant-toggle .participant-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.participants === "3way" ? "3way" : "2way";
        if (next === state.participants) return;
        state.participants = next;
        savePref(STORAGE.participants, state.participants);
        const adjusted = adjustTurnsForParticipants(state.participants, state.turns);
        if (adjusted !== state.turns) {
          state.turns = adjusted;
          savePref(STORAGE.turns, state.turns);
        }
        applyPreferencesToUi();
      });
    });

    if (dom.officeSend) dom.officeSend.addEventListener("click", sendOfficeMessage);
    if (dom.officeInput) {
      dom.officeInput.addEventListener("input", () => {
        autoResizeInput();
        renderAttachmentSendState();
      });
      dom.officeInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          sendOfficeMessage();
        }
      });
    }
    if (dom.attachBtn) dom.attachBtn.addEventListener("click", onAttachButtonClick);
    if (dom.attachInput) dom.attachInput.addEventListener("change", onAttachFileChosen);

    if (dom.roomClearBtn) {
      dom.roomClearBtn.addEventListener("click", () => {
        if (state.roomClear) undoClearRoomView();
        else clearRoomView();
      });
    }

    if (dom.logoutBtn) {
      dom.logoutBtn.addEventListener("click", () => {
        clearSession();
        stopPolling();
        state.feed = [];
        state.optimistic.clear();
        clearAttachment();
        showGate("login");
        showLoginError("");
        initGoogleAuth();
      });
    }

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.session) syncFeed();
    });
  }

  function cacheDom() {
    dom = {
      shell: $(".app-shell"),
      setupView: $("#setup-view"),
      loginView: $("#login-view"),
      appView: $("#app-view"),
      loginError: $("#login-error"),
      googleBtn: $("#google-btn"),
      headerEmail: $("#header-email"),
      logoutBtn: $("#logout-btn"),
      connDot: $("#conn-dot"),
      connText: $("#conn-text"),
      lastSync: $("#last-sync"),
      tabOffice: $("#tab-office"),
      tabRoom: $("#tab-room"),
      panelOffice: $("#panel-office"),
      panelRoom: $("#panel-room"),
      officeThread: $("#office-thread"),
      officeInput: $("#office-input"),
      officeSend: $("#office-send"),
      attachBar: $("#attach-bar"),
      attachChip: $("#attach-chip"),
      attachWarning: $("#attach-warning"),
      attachPreview: $("#attach-preview"),
      attachBtn: $("#attach-btn"),
      attachInput: $("#attach-input"),
      attachStatus: $("#attach-status"),
      helperText: $("#helper-text"),
      turnPills: $("#turn-pills"),
      participantToggle: $("#participant-toggle"),
      roomThread: $("#room-thread"),
      roomStatus: $("#room-status"),
      roomStatusDot: $("#room-status-dot"),
      roomClearBtn: $("#room-clear-btn"),
      toast: $("#toast"),
    };
  }

  function registerServiceWorker() {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const register = () => {
      navigator.serviceWorker.register("./sw.js").catch((err) => {
        console.warn("Service worker registration failed", err);
      });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }

  function init() {
    cacheDom();
    bindEvents();
    registerServiceWorker();
    cfg = window.AI_OFFICE_CONFIG || {};
    configOk = !isPlaceholder(cfg.GOOGLE_CLIENT_ID) && !isPlaceholder(cfg.RELAY_URL);
    if (!configOk) {
      showGate("setup");
      return;
    }
    state.session = loadSession();
    if (state.session) {
      enterApp();
    } else {
      showGate("login");
      initGoogleAuth();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
