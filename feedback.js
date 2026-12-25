/* ============================================================================
 * feedback.js · TL STUDIO 官网意见反馈（聊天气泡式，需登录 TL 账号）
 * ----------------------------------------------------------------------------
 * 用法：在页面 </body> 前引入 <script src="/feedback.js?v=1" defer></script>
 *       （需同时引入 https://api.tlstudio.cn/tl-auth.js，用于登录 / 账号态）
 * 对外：window.TLFeedback = { open(), close(), toggle() }
 *       任何带 data-tlf-open 属性的元素点击后也会打开反馈面板
 * 后端：https://api.tlstudio.cn/feedback/*（Cloudflare Worker + D1）
 * ========================================================================== */
(function () {
  "use strict";

  var API = "https://api.tlstudio.cn/feedback";
  var FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif';
  var POLL_OPEN_MS = 8000;     // 面板打开时的拉取间隔
  var POLL_CLOSED_MS = 60000;  // 面板关闭时的未读检查间隔
  var MAX_LEN = 1000;
  var SEEN_PREFIX = "tl_fb_seen_v1:";

  if (window.__TL_FEEDBACK_LOADED__) return;
  window.__TL_FEEDBACK_LOADED__ = true;

  var ICON_CHAT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 19.5l1.3-4.6A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var ICON_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  var ICON_LOCK = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/><path d="M12 14.5v2"/></svg>';

  var CSS = [
    '.tlf-root{--tlf-ink:#171717;--tlf-sub:#77776f;--tlf-line:rgba(23,23,23,.10);--tlf-soft:#f6f6f4;--tlf-ease:cubic-bezier(.22,1,.36,1);font-family:' + FONT + '}',

    /* 浮动入口（左下角，避开右下角账号按钮） */
    '.tlf-fab{position:fixed;left:20px;bottom:20px;z-index:9998;display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 18px 0 14px;border-radius:999px;border:1px solid rgba(23,23,23,.16);background:#fff;color:#171717;font-family:' + FONT + ';font-size:13px;line-height:1;letter-spacing:.01em;font-weight:500;cursor:pointer;-webkit-appearance:none;appearance:none;box-shadow:0 2px 8px rgba(23,23,23,.08),0 12px 32px rgba(23,23,23,.12);transition:transform .28s var(--tlf-ease),border-color .28s var(--tlf-ease),background .28s var(--tlf-ease)}',
    '.tlf-fab:hover{border-color:rgba(23,23,23,.34);background:#fff;transform:translateY(-1px)}',
    '.tlf-fab:active{transform:translateY(0)}',
    '.tlf-fab:focus-visible{outline:2px solid #171717;outline-offset:3px}',
    '.tlf-fab__ico{display:inline-flex;width:18px;height:18px;flex:0 0 18px}',
    '.tlf-fab__ico svg{display:block;width:18px;height:18px}',
    '.tlf-fab__dot{display:none;width:8px;height:8px;border-radius:50%;background:#e5484d;flex:0 0 8px;box-shadow:0 0 0 2px rgba(229,72,77,.18)}',
    '.tlf-fab.tlf-has-unread .tlf-fab__dot{display:inline-block}',

    /* 面板 */
    '.tlf-panel{position:fixed;left:20px;bottom:76px;z-index:9998;display:flex;flex-direction:column;width:384px;max-width:calc(100vw - 24px);height:min(610px,calc(100vh - 112px));height:min(610px,calc(100dvh - 112px));background:#fff;color:#171717;border:1px solid rgba(23,23,23,.10);border-radius:22px;overflow:hidden;box-shadow:0 2px 10px rgba(23,23,23,.06),0 28px 72px rgba(23,23,23,.22);opacity:0;visibility:hidden;transform:translateY(14px) scale(.98);transform-origin:bottom left;transition:opacity .22s var(--tlf-ease),transform .3s var(--tlf-ease),visibility 0s linear .3s;font-family:' + FONT + '}',
    '.tlf-panel.tlf-open{opacity:1;visibility:visible;transform:none;transition:opacity .22s var(--tlf-ease),transform .3s var(--tlf-ease),visibility 0s}',
    '.tlf-panel *,.tlf-fab *{box-sizing:border-box}',

    '.tlf-head{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:12px 10px 12px 18px;border-bottom:1px solid rgba(23,23,23,.07);background:#fff}',
    '.tlf-head__txt{flex:1;min-width:0}',
    '.tlf-head__title{display:block;font-size:15px;line-height:1.3;font-weight:600;letter-spacing:.01em;color:#171717}',
    '.tlf-head__sub{display:block;margin-top:2px;font-size:11.5px;line-height:1.3;color:var(--tlf-sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tlf-x{flex:0 0 32px;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:transparent;color:#666;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .2s,color .2s}',
    '.tlf-x:hover{background:#f1f1ef;color:#171717}',
    '.tlf-x:focus-visible{outline:2px solid #171717;outline-offset:1px}',

    /* 消息区 */
    '.tlf-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:12px 14px 14px;background:var(--tlf-soft);scrollbar-width:thin;scrollbar-color:rgba(23,23,23,.18) transparent}',
    '.tlf-body::-webkit-scrollbar{width:6px}',
    '.tlf-body::-webkit-scrollbar-thumb{background:rgba(23,23,23,.16);border-radius:3px}',
    '.tlf-time{margin:12px 0 6px;text-align:center;font-size:11px;line-height:1.4;color:#9a9a94;letter-spacing:.02em}',
    '.tlf-row{display:flex;align-items:flex-end;gap:7px;margin:8px 0}',
    '.tlf-row.is-u{justify-content:flex-end}',
    '.tlf-row.is-t{justify-content:flex-start}',
    '.tlf-ava{flex:0 0 26px;width:26px;height:26px;border-radius:50%;background:#171717;color:#fff;font-size:9px;font-weight:700;letter-spacing:.02em;display:inline-flex;align-items:center;justify-content:center;user-select:none}',
    '.tlf-ava.is-ghost{visibility:hidden}',
    '.tlf-bubble{max-width:78%;padding:8px 12px;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}',
    '.tlf-row.is-u .tlf-bubble{background:#171717;color:#fff;border-radius:16px 16px 5px 16px;box-shadow:0 6px 16px rgba(23,23,23,.12)}',
    '.tlf-row.is-t .tlf-bubble{background:#fff;color:#171717;border:1px solid rgba(23,23,23,.08);border-radius:16px 16px 16px 5px;box-shadow:0 4px 14px rgba(23,23,23,.05)}',
    '.tlf-note{margin:14px 0;text-align:center;font-size:12px;line-height:1.6;color:#8a8a84;padding:0 10px}',

    /* 空状态 */
    '.tlf-welcome{display:flex;flex-direction:column;align-items:center;text-align:center;padding:26px 18px 10px}',
    '.tlf-welcome__ico{width:52px;height:52px;border-radius:16px;background:#171717;color:#fff;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 10px 24px rgba(23,23,23,.18)}',
    '.tlf-welcome__ico svg{width:24px;height:24px}',
    '.tlf-welcome__t{margin:14px 0 0;font-size:15px;font-weight:600;color:#171717}',
    '.tlf-welcome__d{margin:6px 0 0;font-size:12.5px;line-height:1.7;color:#77776f;max-width:25em}',
    '.tlf-chips{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:16px}',
    '.tlf-chip{height:32px;padding:0 13px;border-radius:999px;border:1px solid rgba(23,23,23,.14);background:#fff;color:#3a3a37;font-family:' + FONT + ';font-size:12.5px;line-height:1;cursor:pointer;transition:border-color .2s,color .2s,background .2s}',
    '.tlf-chip:hover{border-color:#171717;color:#171717}',
    '.tlf-chip:focus-visible{outline:2px solid #171717;outline-offset:2px}',

    /* 登录门 */
    '.tlf-gate{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;height:100%;padding:26px 30px}',
    '.tlf-gate__ico{width:56px;height:56px;border-radius:50%;background:#171717;color:#fff;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 12px 26px rgba(23,23,23,.18)}',
    '.tlf-gate__t{margin:16px 0 0;font-size:17px;font-weight:600;letter-spacing:.01em;color:#171717}',
    '.tlf-gate__d{margin:8px 0 0;font-size:13px;line-height:1.75;color:#77776f;max-width:23em}',
    '.tlf-gate__btn{margin-top:20px;height:44px;padding:0 24px;border-radius:999px;border:1px solid #171717;background:#171717;color:#fff;font-family:' + FONT + ';font-size:14px;font-weight:500;line-height:1;cursor:pointer;transition:transform .25s var(--tlf-ease),background .25s var(--tlf-ease)}',
    '.tlf-gate__btn:hover{background:#000;transform:translateY(-1px)}',
    '.tlf-gate__btn:active{transform:translateY(0)}',
    '.tlf-gate__btn:focus-visible{outline:2px solid #171717;outline-offset:3px}',
    '.tlf-gate__hint{margin:14px 0 0;font-size:12px;line-height:1.6;color:#9a9a94}',
    '.tlf-gate__err{margin:12px 0 0;font-size:12px;line-height:1.6;color:#c2410c;min-height:1em}',

    /* 输入区 */
    '.tlf-compose{flex:0 0 auto;display:flex;align-items:flex-end;gap:8px;padding:10px 10px 10px 12px;border-top:1px solid rgba(23,23,23,.07);background:#fff}',
    '.tlf-field{flex:1 1 auto;min-width:0;display:flex;align-items:center;padding:0 8px;border:1px solid transparent;border-radius:16px;background:#f4f4f2;transition:background .2s,border-color .2s}',
    '.tlf-field:focus-within{background:#fff;border-color:rgba(23,23,23,.22)}',
    '.tlf-input{display:block;width:100%;min-height:40px;max-height:116px;margin:0;padding:9px 2px;border:0;outline:0;background:transparent;color:#171717;font-family:' + FONT + ';font-size:15px;line-height:1.5;resize:none;box-shadow:none;-webkit-appearance:none;appearance:none}',
    '.tlf-input::placeholder{color:#a3a39c}',
    '.tlf-send{flex:0 0 40px;width:40px;height:40px;padding:0;border:0;border-radius:50%;background:#171717;color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .2s,transform .25s var(--tlf-ease),opacity .2s}',
    '.tlf-send:hover:not(:disabled){background:#000;transform:translateY(-1px)}',
    '.tlf-send:disabled{background:#d6d6d2;cursor:default}',
    '.tlf-send:focus-visible{outline:2px solid #171717;outline-offset:2px}',
    '.tlf-send.is-busy svg{opacity:.4}',
    '[hidden]{display:none !important}',

    /* 移动端：面板贴底、入口变圆钮 */
    '@media (max-width:640px){',
    '.tlf-panel{left:10px;right:10px;width:auto;max-width:none;bottom:74px;height:min(78vh,620px);height:min(78dvh,620px);border-radius:20px;transform-origin:bottom center}',
    '.tlf-input{font-size:16px}',
    '}',
    '@media (max-width:520px){',
    '.tlf-fab{width:48px;height:48px;padding:0;border-radius:50%;justify-content:center;left:16px;bottom:16px}',
    '.tlf-fab__label{display:none}',
    '.tlf-fab__dot{position:absolute;top:9px;right:9px;width:8px;height:8px;box-shadow:0 0 0 2px #fff}',
    '.tlf-panel{bottom:72px}',
    '}',
    '@media (prefers-reduced-motion:reduce){',
    '.tlf-panel,.tlf-panel.tlf-open,.tlf-fab,.tlf-gate__btn,.tlf-send{transition-duration:.001ms !important}',
    '}'
  ].join("");

  var state = {
    token: "",
    username: "",
    messages: [],
    loaded: false,
    loading: false,
    sending: false,
    error: "",
    gateMsg: "",
    authError: ""
  };
  var els = {};
  var pollOpenTimer = 0;
  var pollClosedTimer = 0;
  var lastUnreadCheck = 0;

  function $(sel) { return els.root ? els.root.querySelector(sel) : null; }
  function isOpen() { return !!(els.panel && els.panel.classList.contains("tlf-open")); }
  function isMobile() { return !!(window.matchMedia && window.matchMedia("(max-width:520px)").matches); }

  /* ------------------------------------------------------------ 登录态 */
  function readCached() {
    try {
      var raw = window.localStorage.getItem("tl_site_account");
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (o && typeof o === "object") return o;
    } catch (e) {}
    return null;
  }

  function currentToken() {
    try {
      if (window.TLAuth && typeof window.TLAuth.getToken === "function") {
        var t = window.TLAuth.getToken();
        if (t) return String(t);
      }
    } catch (e) {}
    var c = readCached();
    return (c && c.token) ? String(c.token) : "";
  }

  function currentUsername() {
    try {
      if (window.TLAuth && typeof window.TLAuth.getAccount === "function") {
        var a = window.TLAuth.getAccount();
        if (a && a.username) return String(a.username);
      }
    } catch (e) {}
    var c = readCached();
    return (c && c.account && c.account.username) ? String(c.account.username) : "";
  }

  function openLogin() {
    try {
      if (window.TLAuth && typeof window.TLAuth.open === "function") {
        window.TLAuth.open("login");
        return true;
      }
    } catch (e) {}
    // 兜底：跳到账号中心
    try { window.location.href = "https://api.tlstudio.cn/account"; } catch (e2) {}
    return false;
  }

  /* ------------------------------------------------------------ 已读 / 未读 */
  function seenKey() { return SEEN_PREFIX + (state.username || "").toLowerCase(); }
  function getSeen() {
    try { return Number(window.localStorage.getItem(seenKey()) || 0) || 0; } catch (e) { return 0; }
  }
  function setSeen(ts) {
    try { window.localStorage.setItem(seenKey(), String(ts || 0)); } catch (e) {}
  }
  function hasUnread() {
    if (!state.username) return false;
    var seen = getSeen();
    for (var i = 0; i < state.messages.length; i++) {
      var m = state.messages[i];
      if (m && m.by === "t" && Number(m.ts || 0) > seen) return true;
    }
    return false;
  }
  function paintUnread() {
    if (!els.fab) return;
    var on = hasUnread();
    els.fab.classList.toggle("tlf-has-unread", on);
    els.fab.setAttribute("aria-label", on ? "意见反馈，有新的回复" : "意见反馈");
  }

  /* ------------------------------------------------------------ 网络 */
  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = { "Accept": "application/json" };
    if (opts.body) headers["Content-Type"] = "application/json";
    if (state.token) headers["Authorization"] = "Bearer " + state.token;
    return fetch(API + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
      credentials: "omit"
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        return { status: res.status, ok: res.ok, data: data };
      });
    });
  }

  function loadMessages(opts) {
    opts = opts || {};
    if (!state.token) { state.loaded = false; state.messages = []; render(); return Promise.resolve(); }
    if (state.loading) return Promise.resolve();
    state.loading = true;
    if (!state.loaded) render();
    var tk = state.token;
    return apiFetch("/messages", { method: "GET" }).then(function (r) {
      if (tk !== state.token) return; // 期间切换了账号
      state.loading = false;
      if (r.ok && r.data && r.data.ok) {
        state.authError = "";
        state.error = "";
        state.messages = Array.isArray(r.data.messages) ? r.data.messages : [];
        if (r.data.user) state.username = String(r.data.user);
        state.loaded = true;
        if (isOpen()) markSeen();
        render(opts.keepScroll);
        if (opts.scroll !== false) scrollToBottom();
      } else {
        state.loaded = true;
        if (r.status === 401) {
          state.authError = (r.data && r.data.message) || "登录已过期，请重新登录";
          state.messages = [];
        } else if (r.data && r.data.code === "AUTH_UNAVAILABLE") {
          state.error = "账号服务暂时不可用，请稍后再试";
        } else {
          state.error = "消息加载失败，请稍后再试";
        }
        render();
      }
      paintUnread();
    }).catch(function () {
      if (tk !== state.token) return;
      state.loading = false;
      state.error = "连不上服务器，请检查网络后重试";
      render();
    });
  }

  function markSeen() {
    var max = 0;
    for (var i = 0; i < state.messages.length; i++) {
      max = Math.max(max, Number(state.messages[i].ts || 0));
    }
    if (max > getSeen()) setSeen(max);
    paintUnread();
  }

  function sendMessage(text) {
    var t = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (!t) return;
    if (Array.from(t).length > MAX_LEN) { state.error = "消息太长了（最多 " + MAX_LEN + " 字）"; render(); return; }
    if (state.sending || !state.token) return;
    state.sending = true;
    state.error = "";
    render();
    var tk = state.token;
    apiFetch("/send", { method: "POST", body: { text: t } }).then(function (r) {
      if (tk !== state.token) return;
      state.sending = false;
      if (r.ok && r.data && r.data.ok && r.data.message) {
        var m = r.data.message;
        var dup = false;
        for (var i = 0; i < state.messages.length; i++) {
          if (m.id != null && state.messages[i].id === m.id) { dup = true; break; }
        }
        if (!dup) state.messages.push(m);
        if (r.data.user) state.username = String(r.data.user);
        state.loaded = true;
        if (els.input) { els.input.value = ""; autoGrow(); }
        markSeen();
        render();
        scrollToBottom();
        focusInput();
      } else {
        if (r.status === 401) {
          state.authError = (r.data && r.data.message) || "登录已过期，请重新登录";
        } else {
          state.error = (r.data && r.data.message) || "发送失败，请稍后再试";
        }
        render();
      }
      paintUnread();
    }).catch(function () {
      if (tk !== state.token) return;
      state.sending = false;
      state.error = "发送失败，请检查网络后重试";
      render();
    });
  }

  /* ------------------------------------------------------------ 渲染 */
  function fmtTime(ts) {
    var d = new Date(ts);
    var now = new Date();
    function p(n) { return n < 10 ? "0" + n : "" + n; }
    var hm = p(d.getHours()) + ":" + p(d.getMinutes());
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return "今天 " + hm;
    var y = new Date(now.getTime() - 86400000);
    if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) return "昨天 " + hm;
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
    return d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function welcomeNode() {
    var w = el("div", "tlf-welcome");
    var ico = el("span", "tlf-welcome__ico");
    ico.innerHTML = ICON_CHAT;
    w.appendChild(ico);
    w.appendChild(el("p", "tlf-welcome__t", "有什么想对我们说的？"));
    w.appendChild(el("p", "tlf-welcome__d", "遇到问题、想要新功能、或者只是吐槽，都可以直接发在这里。你的反馈会绑定到当前账号，团队回复会出现在这个对话里。"));
    var chips = el("div", "tlf-chips");
    var tips = [
      ["遇到问题", "遇到一个问题：", ""],
      ["功能建议", "想要一个功能：", ""],
      ["账号 / 卡密", "账号或卡密问题：", ""]
    ];
    tips.forEach(function (t) {
      var b = el("button", "tlf-chip", t[0]);
      b.type = "button";
      b.addEventListener("click", function () {
        if (!state.token) { openLogin(); return; }
        if (!els.input) return;
        var v = els.input.value;
        if (!v || !v.trim()) els.input.value = t[1];
        autoGrow();
        focusInput();
        try { els.input.setSelectionRange(els.input.value.length, els.input.value.length); } catch (e) {}
        updateSendState();
      });
      chips.appendChild(b);
    });
    w.appendChild(chips);
    return w;
  }

  function gateNode(msg) {
    var g = el("div", "tlf-gate");
    var ico = el("span", "tlf-gate__ico");
    ico.innerHTML = ICON_LOCK;
    g.appendChild(ico);
    g.appendChild(el("p", "tlf-gate__t", "登录后即可反馈"));
    g.appendChild(el("p", "tlf-gate__d", "反馈会绑定到你的 TL 账号，团队回复直接出现在这里，换个设备登录也能看到。"));
    var btn = el("button", "tlf-gate__btn", "登录 TL 账号");
    btn.type = "button";
    btn.addEventListener("click", function () { openLogin(); });
    g.appendChild(btn);
    var hint = el("p", "tlf-gate__hint", "还没有账号？登录窗口里可以直接注册。");
    g.appendChild(hint);
    if (msg) g.appendChild(el("p", "tlf-gate__err", msg));
    return g;
  }

  function renderBody() {
    if (!els.body) return;
    var body = els.body;
    body.innerHTML = "";

    if (!state.token) {
      body.appendChild(gateNode(state.gateMsg || ""));
      return;
    }
    if (state.authError) {
      // token 在但后端判定失效：清掉旧消息，显示重新登录
      body.appendChild(gateNode(state.authError));
      return;
    }
    if (state.loading && !state.loaded) {
      body.appendChild(el("p", "tlf-note", "正在加载消息…"));
      return;
    }
    if (!state.messages.length) {
      if (!state.error) body.appendChild(welcomeNode());
    }

    var prevBy = "";
    var prevTs = 0;
    state.messages.forEach(function (m) {
      var ts = Number(m.ts || 0);
      if (!prevTs || ts - prevTs > 5 * 60 * 1000) {
        body.appendChild(el("div", "tlf-time", fmtTime(ts)));
      }
      var by = m.by === "t" ? "t" : "u";
      var row = el("div", "tlf-row " + (by === "t" ? "is-t" : "is-u"));
      if (by === "t") {
        var ava = el("span", "tlf-ava" + (prevBy === "t" ? " is-ghost" : ""), "TL");
        ava.setAttribute("aria-hidden", "true");
        row.appendChild(ava);
      }
      var b = el("div", "tlf-bubble", String(m.text == null ? "" : m.text));
      row.appendChild(b);
      body.appendChild(row);
      prevBy = by;
      prevTs = ts;
    });

    if (state.error) body.appendChild(el("p", "tlf-note", state.error));
  }

  function renderChrome() {
    if (!els.root) return;
    var logged = !!state.token && !state.authError;
    if (els.headSub) {
      if (logged && state.username) els.headSub.textContent = "已登录 " + state.username + " · 团队会在这里回复";
      else els.headSub.textContent = "工作日内通常 24 小时内回复";
    }
    if (els.compose) els.compose.hidden = !logged;
    updateSendState();
  }

  function render(keepScroll) {
    if (!els.body) return;
    var body = els.body;
    var nearBottom = (body.scrollHeight - body.scrollTop - body.clientHeight) < 48;
    var top = body.scrollTop;
    renderBody();
    renderChrome();
    if (keepScroll) body.scrollTop = top;
    else if (nearBottom) body.scrollTop = body.scrollHeight;
  }

  function scrollToBottom() {
    if (!els.body) return;
    els.body.scrollTop = els.body.scrollHeight;
  }

  function updateSendState() {
    if (!els.send) return;
    var v = els.input ? els.input.value.trim() : "";
    var n = Array.from(v).length;
    var over = n > MAX_LEN;
    els.send.disabled = state.sending || !v || over;
    els.send.classList.toggle("is-busy", state.sending);
    if (els.input) els.input.setAttribute("aria-label", "反馈内容");
  }

  function autoGrow() {
    if (!els.input) return;
    els.input.style.height = "auto";
    els.input.style.height = Math.min(116, Math.max(40, els.input.scrollHeight + 2)) + "px";
  }

  function focusInput() {
    if (!els.input || isMobile()) return;
    try { els.input.focus({ preventScroll: true }); } catch (e) { try { els.input.focus(); } catch (e2) {} }
  }

  /* ------------------------------------------------------------ 开关 / 轮询 */
  function startOpenPoll() {
    stopOpenPoll();
    pollOpenTimer = window.setInterval(function () {
      if (!isOpen() || !state.token) return;
      if (document.visibilityState && document.visibilityState !== "visible") return;
      if (state.sending) return;
      loadMessages({ keepScroll: true, scroll: false });
    }, POLL_OPEN_MS);
  }
  function stopOpenPoll() {
    if (pollOpenTimer) { window.clearInterval(pollOpenTimer); pollOpenTimer = 0; }
  }

  function backgroundCheck(force) {
    if (!state.token || !document.visibilityState || document.visibilityState !== "visible") return;
    var now = Date.now();
    if (!force && now - lastUnreadCheck < 20000) return;
    lastUnreadCheck = now;
    var tk = state.token;
    apiFetch("/messages", { method: "GET" }).then(function (r) {
      if (tk !== state.token) return;
      if (r.ok && r.data && r.data.ok && Array.isArray(r.data.messages)) {
        state.messages = r.data.messages;
        if (r.data.user) state.username = String(r.data.user);
        state.authError = "";
        state.loaded = true;
        if (isOpen()) markSeen();
        paintUnread();
        if (isOpen()) render(true);
      } else if (r.status === 401) {
        state.authError = (r.data && r.data.message) || "登录已过期，请重新登录";
        paintUnread();
        if (isOpen()) render();
      }
    }).catch(function () {});
  }

  function openPanel() {
    if (!els.panel) return;
    els.panel.classList.add("tlf-open");
    els.panel.setAttribute("aria-hidden", "false");
    if (els.fab) els.fab.setAttribute("aria-expanded", "true");
    syncAuth(true);
    if (state.token) {
      state.gateMsg = "";
      loadMessages({ scroll: true });
      setTimeout(focusInput, 260);
    } else {
      render();
    }
    startOpenPoll();
  }

  function closePanel(returnFocus) {
    if (!els.panel) return;
    els.panel.classList.remove("tlf-open");
    els.panel.setAttribute("aria-hidden", "true");
    if (els.fab) {
      els.fab.setAttribute("aria-expanded", "false");
      if (returnFocus) { try { els.fab.focus({ preventScroll: true }); } catch (e) { try { els.fab.focus(); } catch (e2) {} } }
    }
    stopOpenPoll();
    if (state.token) backgroundCheck(true);
  }

  function togglePanel() { if (isOpen()) closePanel(true); else openPanel(); }

  /* 登录态同步：token 变了才重置会话 */
  function syncAuth(force) {
    var tk = currentToken();
    var un = currentUsername();
    if (!force && tk === state.token) {
      if (un && un !== state.username) state.username = un;
      return;
    }
    var changed = tk !== state.token;
    state.token = tk;
    state.username = un || (tk ? state.username : "");
    if (changed) {
      state.authError = "";
      state.error = "";
      state.gateMsg = "";
      state.loaded = false;
      state.loading = false;
      state.sending = false;
      state.messages = [];
      if (!tk) {
        if (els.input) els.input.value = "";
      }
    }
    if (tk) {
      if (isOpen()) { loadMessages({ scroll: true }); }
      else { render(); backgroundCheck(true); }
    } else {
      render();
      paintUnread();
    }
  }

  /* ------------------------------------------------------------ DOM */
  function build() {
    if (document.getElementById("tlfRoot")) return;
    if (!document.body) return;
    if (!document.getElementById("tlfStyle")) {
      var st = document.createElement("style");
      st.id = "tlfStyle";
      st.appendChild(document.createTextNode(CSS));
      document.head.appendChild(st);
    }

    var root = el("div", "tlf-root");
    root.id = "tlfRoot";

    // 浮动入口
    var fab = el("button", "tlf-fab");
    fab.type = "button";
    fab.setAttribute("aria-haspopup", "dialog");
    fab.setAttribute("aria-controls", "tlfPanel");
    fab.setAttribute("aria-expanded", "false");
    fab.setAttribute("aria-label", "意见反馈");
    var fabIco = el("span", "tlf-fab__ico");
    fabIco.innerHTML = ICON_CHAT;
    fab.appendChild(fabIco);
    fab.appendChild(el("span", "tlf-fab__label", "反馈"));
    fab.appendChild(el("i", "tlf-fab__dot"));
    fab.addEventListener("click", togglePanel);
    root.appendChild(fab);

    // 面板
    var panel = el("section", "tlf-panel");
    panel.id = "tlfPanel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "false");
    panel.setAttribute("aria-label", "意见反馈");
    panel.setAttribute("aria-hidden", "true");

    var head = el("header", "tlf-head");
    var headTxt = el("div", "tlf-head__txt");
    headTxt.appendChild(el("strong", "tlf-head__title", "意见反馈"));
    var headSub = el("span", "tlf-head__sub", "工作日内通常 24 小时内回复");
    headTxt.appendChild(headSub);
    head.appendChild(headTxt);
    var x = el("button", "tlf-x");
    x.type = "button";
    x.setAttribute("aria-label", "关闭反馈窗口");
    x.innerHTML = ICON_CLOSE;
    x.addEventListener("click", function () { closePanel(true); });
    head.appendChild(x);
    panel.appendChild(head);

    var body = el("div", "tlf-body");
    body.setAttribute("aria-live", "polite");
    panel.appendChild(body);

    var compose = el("div", "tlf-compose");
    compose.hidden = true;
    var field = el("div", "tlf-field");
    var input = document.createElement("textarea");
    input.className = "tlf-input";
    input.rows = 1;
    input.maxLength = MAX_LEN;
    input.placeholder = "说点什么…";
    input.setAttribute("enterkeyhint", "send");
    input.addEventListener("input", function () { autoGrow(); updateSendState(); });
    input.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.shiftKey) return;
      if (isMobile()) return; // 手机端回车换行，用按钮发送
      e.preventDefault();
      if (els.send && !els.send.disabled) submit();
    });
    field.appendChild(input);
    compose.appendChild(field);
    var send = el("button", "tlf-send");
    send.type = "button";
    send.disabled = true;
    send.setAttribute("aria-label", "发送");
    send.innerHTML = ICON_SEND;
    send.addEventListener("click", submit);
    compose.appendChild(send);
    panel.appendChild(compose);

    root.appendChild(panel);
    document.body.appendChild(root);

    els.root = root;
    els.fab = fab;
    els.panel = panel;
    els.headSub = headSub;
    els.body = body;
    els.compose = compose;
    els.input = input;
    els.send = send;

    function submit() {
      if (!state.token) { openLogin(); return; }
      var v = input ? input.value : "";
      if (!v.trim()) return;
      sendMessage(v);
    }

    // Esc 关闭（账号登录弹窗开着时让弹窗优先，不连带关掉反馈面板）
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !isOpen()) return;
      var m = document.querySelector(".tl-auth-modal");
      if (m && m.getAttribute("data-open") === "1") return;
      closePanel(true);
    }, true);

    // 站点内任意 data-tlf-open 入口（如页脚「意见反馈」）
    document.addEventListener("click", function (e) {
      var t = e.target && e.target.closest ? e.target.closest("[data-tlf-open]") : null;
      if (!t) return;
      e.preventDefault();
      openPanel();
    });

    // 兼容补丁：tl-auth 登录弹窗的关闭按钮里嵌了 svg，点到 svg 时它自己的 data-tl-close 判定会落空；
    // 这里在捕获阶段拦一下，改成直接 click 按钮本体，让弹窗能正常关闭。
    document.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var btn = t.closest(".tl-auth-modal [data-tl-close='1']");
      if (btn && t !== btn) {
        e.preventDefault();
        e.stopPropagation();
        try { btn.click(); } catch (err) {}
      }
    }, true);

    // 登录态变化
    document.addEventListener("tl-auth:change", function () { syncAuth(false); });
    try { if (window.TLAuth && typeof window.TLAuth.on === "function") window.TLAuth.on("change", function () { syncAuth(false); }); } catch (e) {}

    // 页面回到前台时补一次未读检查
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      if (isOpen() && state.token) loadMessages({ keepScroll: true, scroll: false });
      else backgroundCheck(false);
    });

    // 关闭态低频未读检查
    pollClosedTimer = window.setInterval(function () {
      if (isOpen()) return;
      backgroundCheck(false);
    }, POLL_CLOSED_MS);

    // 初始化
    state.token = currentToken();
    state.username = currentUsername();
    render();
    paintUnread();
    if (state.token) {
      if (isOpen()) loadMessages({ scroll: true });
      else backgroundCheck(true);
    }
  }

  /* ------------------------------------------------------------ 启动 */
  function boot() {
    build();
    if (!window.TLAuth) {
      // tl-auth.js 没加载到时，退化为仅读 localStorage 的登录态
      setTimeout(function () { syncAuth(true); }, 800);
    }
  }

  window.TLFeedback = {
    open: function () { openPanel(); },
    close: function () { closePanel(); },
    toggle: function () { togglePanel(); }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
