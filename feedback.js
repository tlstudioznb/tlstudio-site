/* ============================================================================
 * feedback.js · TL STUDIO 官网意见反馈（聊天气泡式，需登录 TL 账号）
 * ----------------------------------------------------------------------------
 * 用法：在页面 </body> 前引入 <script src="/feedback.js?v=3" defer></script>
 *       （需同时引入 https://api.tlstudio.cn/tl-auth.js，用于登录 / 账号态）
 * 对外：window.TLFeedback = { open(), close(), toggle() }
 *       任何带 data-tlf-open 属性的元素点击后也会打开反馈面板
 * 能力：文字 + 图片（JPG/PNG/WebP/GIF，≤8MB）+ 视频（MP4/WebM/MOV，≤20MB）
 *       每条消息最多 4 个附件；自己发出的消息 2 分钟内可撤回
 * 后端：https://api.tlstudio.cn/feedback/*（Cloudflare Worker + D1 + KV）
 * ========================================================================== */
(function () {
  "use strict";

  var API = "https://api.tlstudio.cn/feedback";
  var FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif';
  var POLL_OPEN_MS = 8000;     // 面板打开时的拉取间隔
  var POLL_CLOSED_MS = 60000;  // 面板关闭时的未读检查间隔
  var MAX_LEN = 1000;
  var MAX_MEDIA = 4;
  var IMG_MAX = 8 * 1024 * 1024;
  var VID_MAX = 20 * 1024 * 1024;
  var SEEN_PREFIX = "tl_fb_seen_v1:";
  var IMG_RE = /^image\/(jpeg|png|webp|gif)$/;
  var VID_RE = /^video\/(mp4|webm|quicktime|ogg)$/;
  var EXT_TYPE = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif",
    mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg"
  };
  var ACCEPT = "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg";

  if (window.__TL_FEEDBACK_LOADED__) return;
  window.__TL_FEEDBACK_LOADED__ = true;

  var ICON_CHAT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 19.5l1.3-4.6A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var ICON_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  var ICON_LOCK = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/><path d="M12 14.5v2"/></svg>';
  var ICON_PLUS = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="9.5" r="1.4"/><path d="M4.5 16.5 9.5 12l3.5 3.2 2.6-2.3 3.9 3.6"/></svg>';
  var ICON_PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>';
  var ICON_XS = '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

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
    '.tlf-recall{margin:10px 0;text-align:center;font-size:11.5px;line-height:1.5;color:#9a9a94}',
    '.tlf-row{display:flex;align-items:flex-end;gap:6px;margin:8px 0}',
    '.tlf-row.is-u{justify-content:flex-end}',
    '.tlf-row.is-t{justify-content:flex-start}',
    '.tlf-ava{flex:0 0 26px;width:26px;height:26px;border-radius:50%;background:#171717;color:#fff;font-size:9px;font-weight:700;letter-spacing:.02em;display:inline-flex;align-items:center;justify-content:center;user-select:none}',
    '.tlf-ava.is-ghost{visibility:hidden}',
    '.tlf-bubble{max-width:78%;padding:8px 12px;font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}',
    '.tlf-row.is-u .tlf-bubble{background:#171717;color:#fff;border-radius:16px 16px 5px 16px;box-shadow:0 6px 16px rgba(23,23,23,.12)}',
    '.tlf-row.is-t .tlf-bubble{background:#fff;color:#171717;border:1px solid rgba(23,23,23,.08);border-radius:16px 16px 16px 5px;box-shadow:0 4px 14px rgba(23,23,23,.05)}',
    '.tlf-bubble.has-media{padding:5px}',
    '.tlf-bubble.tlf-media-only{padding:0;background:transparent !important;border:0 !important;box-shadow:none !important;border-radius:0}',
    '.tlf-mtext{display:block;padding:4px 7px 3px;white-space:pre-wrap}',
    '.tlf-media{display:flex;flex-direction:column;align-items:flex-start;gap:4px}',
    '.tlf-thumb{display:block;border:0;padding:0;margin:0;background:#e9e9e6;border-radius:12px;overflow:hidden;line-height:0;max-width:230px;cursor:zoom-in;text-decoration:none}',
    '.tlf-thumb img{display:block;width:auto;max-width:230px;max-height:300px;min-width:60px;min-height:44px;object-fit:cover}',
    '.tlf-video{display:block;width:246px;max-width:100%;max-height:320px;border:0;border-radius:12px;background:#000;outline:none}',
    '.tlf-video:focus-visible{outline:2px solid #171717;outline-offset:2px}',

    /* 撤回按钮 */
    '.tlf-undo{flex:0 0 auto;height:26px;padding:0 9px;margin-bottom:2px;border:1px solid rgba(23,23,23,.12);border-radius:999px;background:#fff;color:#77776f;font-family:' + FONT + ';font-size:11.5px;line-height:1;cursor:pointer;white-space:nowrap;transition:color .2s,border-color .2s,opacity .2s}',
    '.tlf-undo:hover{color:#171717;border-color:rgba(23,23,23,.36)}',
    '.tlf-undo:focus-visible{outline:2px solid #171717;outline-offset:2px}',
    '@media (hover:hover){.tlf-undo{opacity:0}.tlf-row:hover .tlf-undo,.tlf-row:focus-within .tlf-undo{opacity:1}}',
    '.tlf-undo[disabled]{opacity:.45;cursor:default}',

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

    /* 附件预览条 */
    '.tlf-attach{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:8px;padding:10px 12px 2px;border-top:1px solid rgba(23,23,23,.07);background:#fff}',
    '.tlf-att{position:relative;display:flex;align-items:center;gap:8px;max-width:100%;padding:5px 26px 5px 5px;border:1px solid rgba(23,23,23,.10);border-radius:12px;background:#f6f6f4}',
    '.tlf-att__pic{flex:0 0 40px;width:40px;height:40px;border-radius:8px;overflow:hidden;background:#e3e3df;display:inline-flex;align-items:center;justify-content:center;color:#fff}',
    '.tlf-att__pic img,.tlf-att__pic video{display:block;width:100%;height:100%;object-fit:cover}',
    '.tlf-att__pic.is-vid{background:#171717}',
    '.tlf-att__meta{min-width:0;display:flex;flex-direction:column;gap:1px}',
    '.tlf-att__name{font-size:12px;line-height:1.35;color:#171717;max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.tlf-att__sub{font-size:11px;line-height:1.35;color:#8a8a84;white-space:nowrap}',
    '.tlf-att.is-err .tlf-att__sub{color:#c2410c}',
    '.tlf-att.is-up .tlf-att__pic{opacity:.55}',
    '.tlf-att__rm{position:absolute;top:2px;right:2px;width:20px;height:20px;padding:0;border:0;border-radius:50%;background:rgba(23,23,23,.72);color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;line-height:1}',
    '.tlf-att__rm:focus-visible{outline:2px solid #171717;outline-offset:1px}',

    /* 输入区 */
    '.tlf-compose{flex:0 0 auto;display:flex;align-items:flex-end;gap:6px;padding:10px;border-top:1px solid rgba(23,23,23,.07);background:#fff}',
    '.tlf-plus{flex:0 0 36px;width:36px;height:40px;padding:0;border:0;border-radius:10px;background:transparent;color:#666;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .2s,color .2s}',
    '.tlf-plus:hover{background:#f1f1ef;color:#171717}',
    '.tlf-plus:focus-visible{outline:2px solid #171717;outline-offset:1px}',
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
    '.tlf-att__name{max-width:110px}',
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
    recalling: {},
    error: "",
    gateMsg: "",
    authError: "",
    recallMs: 120000,
    clockOffset: 0,     // 服务器时间 - 本机时间，避免本机时钟偏差影响撤回时限
    attach: []          // { uid, file, name, kind, type, size, status:'up'|'done'|'err', err, id, url }
  };
  var els = {};
  var pollOpenTimer = 0;
  var pollClosedTimer = 0;
  var lastUnreadCheck = 0;
  var uidSeq = 0;

  function $(sel) { return els.root ? els.root.querySelector(sel) : null; }
  function isOpen() { return !!(els.panel && els.panel.classList.contains("tlf-open")); }
  function isMobile() { return !!(window.matchMedia && window.matchMedia("(max-width:520px)").matches); }
  function mediaUrl(id) { return API + "/media/" + encodeURIComponent(id); }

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
      if (m && m.by === "t" && !m.recalled && Number(m.ts || 0) > seen) return true;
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
      if (tk !== state.token) return;
      state.loading = false;
      if (r.ok && r.data && r.data.ok) {
        state.authError = "";
        if (state.errorAuto) { state.error = ""; state.errorAuto = false; }
        state.messages = Array.isArray(r.data.messages) ? r.data.messages : [];
        if (r.data.user) state.username = String(r.data.user);
        if (r.data.recallMs) state.recallMs = Number(r.data.recallMs) || 120000;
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
      state.errorAuto = true;
      render();
    });
  }

  function markSeen() {
    var max = 0;
    for (var i = 0; i < state.messages.length; i++) {
      if (state.messages[i].recalled) continue;
      max = Math.max(max, Number(state.messages[i].ts || 0));
    }
    if (max > getSeen()) setSeen(max);
    paintUnread();
  }

  function sendMessage(text) {
    var t = String(text || "").replace(/\r\n?/g, "\n").trim();
    if (t && Array.from(t).length > MAX_LEN) { state.error = "消息太长了（最多 " + MAX_LEN + " 字）"; render(); return; }
    if (state.sending || !state.token) return;

    // 附件校验：上传中不能发；有失败项要用户先移除
    var readyIds = [];
    for (var i = 0; i < state.attach.length; i++) {
      var a = state.attach[i];
      if (a.status === "up") return;
      if (a.status === "err") { state.error = "有附件上传失败，请移除后再发送"; state.errorAuto = false; render(); return; }
      if (a.status === "done" && a.id) readyIds.push(a.id);
    }
    if (!t && !readyIds.length) return;

    state.sending = true;
    state.error = "";
    render();
    var tk = state.token;
    var payload = { text: t };
    if (readyIds.length) payload.media = readyIds;
    apiFetch("/send", { method: "POST", body: payload }).then(function (r) {
      if (tk !== state.token) return;
      state.sending = false;
      if (r.ok && r.data && r.data.ok && r.data.message) {
        var m = r.data.message;
        if (m.media === undefined) m.media = [];
        var dup = false;
        for (var k = 0; k < state.messages.length; k++) {
          if (m.id != null && state.messages[k].id === m.id) { dup = true; break; }
        }
        if (!dup) state.messages.push(m);
        if (r.data.user) state.username = String(r.data.user);
        state.loaded = true;
        if (els.input) { els.input.value = ""; autoGrow(); }
        clearAttach();
        markSeen();
        render();
        scrollToBottom();
        focusInput();
      } else {
        if (r.status === 401) {
          state.authError = (r.data && r.data.message) || "登录已过期，请重新登录";
        } else {
          state.error = (r.data && r.data.message) || "发送失败，请稍后再试";
          // 附件已被用掉或失效时，标出来让用户重新选
          if (r.data && r.data.code === "BAD_MEDIA") {
            state.attach.forEach(function (x) { if (x.status === "done") { x.status = "err"; x.err = "已失效，请移除"; } });
            renderAttach();
          }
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

  function recallMessage(id) {
    if (id == null || !state.token) return;
    if (state.recalling[id]) return;
    state.recalling[id] = true;
    state.error = "";
    render();
    var tk = state.token;
    apiFetch("/recall", { method: "POST", body: { id: id } }).then(function (r) {
      delete state.recalling[id];
      if (tk !== state.token) return;
      if (r.ok && r.data && r.data.ok) {
        for (var i = 0; i < state.messages.length; i++) {
          if (state.messages[i].id === id) { state.messages[i].recalled = true; state.messages[i].text = ""; state.messages[i].media = []; }
        }
        render();
      } else {
        if (r.status === 409) state.error = (r.data && r.data.message) || "发出超过 2 分钟的消息不能撤回";
        else if (r.status === 404) state.error = "消息已不存在";
        else state.error = (r.data && r.data.message) || "撤回失败，请稍后再试";
        render();
        loadMessages({ keepScroll: true, scroll: false });
      }
    }).catch(function () {
      delete state.recalling[id];
      if (tk !== state.token) return;
      state.error = "撤回失败，请检查网络后重试";
      state.errorAuto = false;
      render();
    });
  }

  /* ------------------------------------------------------------ 附件 */
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1) + " MB";
    return Math.max(1, Math.round(n / 1024)) + " KB";
  }

  function inferType(file) {
    var t = String(file.type || "").toLowerCase();
    if (t === "image/jpg") t = "image/jpeg";
    if (t && (IMG_RE.test(t) || VID_RE.test(t))) return t;
    var m = /\.([a-z0-9]+)$/i.exec(file.name || "");
    var ext = m ? m[1].toLowerCase() : "";
    return EXT_TYPE[ext] || "";
  }

  function clearAttach() {
    state.attach.forEach(function (a) { if (a.url) { try { URL.revokeObjectURL(a.url); } catch (e) {} } });
    state.attach = [];
    renderAttach();
  }

  function removeAttach(uid) {
    var next = [];
    for (var i = 0; i < state.attach.length; i++) {
      var a = state.attach[i];
      if (a.uid === uid) { if (a.url) { try { URL.revokeObjectURL(a.url); } catch (e) {} } }
      else next.push(a);
    }
    state.attach = next;
    renderAttach();
  }

  function pickFiles(list) {
    if (!list || !list.length) return;
    if (!state.token) { openLogin(); return; }
    var files = Array.prototype.slice.call(list);
    var errMsg = "";
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var type = inferType(f);
      var isImg = IMG_RE.test(type);
      var isVid = VID_RE.test(type);
      if (!type || (!isImg && !isVid)) {
        errMsg = "「" + (f.name || "文件") + "」格式不支持，只能发 JPG / PNG / WebP / GIF 图片或 MP4 / WebM / MOV 视频";
        continue;
      }
      if (state.attach.length >= MAX_MEDIA) { errMsg = "每条消息最多发 " + MAX_MEDIA + " 个图片/视频"; break; }
      var limit = isImg ? IMG_MAX : VID_MAX;
      if (f.size > limit) { errMsg = "「" + (f.name || "文件") + "」太大了，" + (isImg ? "图片最大 8MB" : "视频最大 20MB"); continue; }
      if (!f.size) { errMsg = "「" + (f.name || "文件") + "」是空文件"; continue; }
      // 重复选择同一个文件不重复添加
      var dup = false;
      for (var j = 0; j < state.attach.length; j++) {
        var e = state.attach[j];
        if (e.file && e.file.name === f.name && e.file.size === f.size && e.file.lastModified === f.lastModified) { dup = true; break; }
      }
      if (dup) continue;
      var item = {
        uid: ++uidSeq,
        file: f,
        name: f.name || (isImg ? "图片" : "视频"),
        kind: isImg ? "image" : "video",
        type: type,
        size: f.size,
        status: "up",
        err: "",
        id: "",
        url: ""
      };
      try { item.url = URL.createObjectURL(f); } catch (e2) { item.url = ""; }
      state.attach.push(item);
    }
    state.error = errMsg;
    renderAttach();
    render();
    state.attach.forEach(function (a) { if (a.status === "up") uploadOne(a); });

    if (els.file) { try { els.file.value = ""; } catch (e3) {} }
    if (!errMsg) focusInput();
  }

  function uploadOne(item) {
    var tk = state.token;
    if (!tk) return;
    var headers = { "Authorization": "Bearer " + tk, "Content-Type": item.type, "X-File-Name": encodeURIComponent(item.name) };
    fetch(API + "/upload", { method: "POST", headers: headers, body: item.file, credentials: "omit" })
      .then(function (res) {
        return res.text().then(function (txt) {
          var data = null;
          try { data = JSON.parse(txt); } catch (e) { data = null; }
          return { status: res.status, ok: res.ok, data: data };
        });
      })
      .then(function (r) {
        if (tk !== state.token) return;
        if (r.ok && r.data && r.data.ok && r.data.media && r.data.media.id) {
          item.status = "done";
          item.id = r.data.media.id;
          item.err = "";
        } else {
          item.status = "err";
          item.err = (r.data && r.data.message) || (r.status === 401 ? "登录已过期，请重新登录" : "上传失败");
        }
        renderAttach();
        render();
      })
      .catch(function () {
        if (tk !== state.token) return;
        item.status = "err";
        item.err = "上传失败，请检查网络";
        renderAttach();
        render();
      });
  }

  function renderAttach() {
    if (!els.attach) return;
    var box = els.attach;
    box.textContent = "";
    if (!state.attach.length || !state.token || state.authError) { box.hidden = true; return; }
    box.hidden = false;
    state.attach.forEach(function (a) {
      var chip = el("div", "tlf-att" + (a.status === "up" ? " is-up" : "") + (a.status === "err" ? " is-err" : ""));
      var pic = el("span", "tlf-att__pic" + (a.kind === "video" ? " is-vid" : ""));
      if (a.kind === "video") {
        pic.innerHTML = ICON_PLAY;
      } else if (a.url) {
        var im = document.createElement("img");
        im.alt = "";
        im.src = a.url;
        pic.appendChild(im);
      }
      chip.appendChild(pic);
      var meta = el("span", "tlf-att__meta");
      meta.appendChild(el("span", "tlf-att__name", a.name));
      var sub = a.status === "up" ? "上传中…" : (a.status === "err" ? (a.err || "上传失败") : fmtSize(a.size));
      meta.appendChild(el("span", "tlf-att__sub", sub));
      chip.appendChild(meta);
      var rm = el("button", "tlf-att__rm");
      rm.type = "button";
      rm.setAttribute("aria-label", "移除 " + a.name);
      rm.innerHTML = ICON_XS;
      rm.addEventListener("click", function () { removeAttach(a.uid); });
      chip.appendChild(rm);
      box.appendChild(chip);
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
    w.appendChild(el("p", "tlf-welcome__d", "遇到问题、想要新功能、或者只是吐槽，都可以直接发在这里，也可以发图片和视频。你的反馈会绑定到当前账号，团队回复会出现在这个对话里。"));
    var chips = el("div", "tlf-chips");
    var tips = [
      ["遇到问题", "遇到一个问题："],
      ["功能建议", "想要一个功能："],
      ["账号 / 卡密", "账号或卡密问题："]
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
    g.appendChild(el("p", "tlf-gate__hint", "还没有账号？登录窗口里可以直接注册。"));
    if (msg) g.appendChild(el("p", "tlf-gate__err", msg));
    return g;
  }

  function canRecall(m) {
    if (!m || m.by !== "u" || m.recalled || m.id == null) return false;
    var age = (Date.now() + state.clockOffset) - Number(m.ts || 0);
    return age <= state.recallMs;
  }

  function mediaNode(media) {
    var wrap = el("div", "tlf-media");
    media.forEach(function (x) {
      var url = mediaUrl(x.id);
      if (x.kind === "video") {
        var v = document.createElement("video");
        v.className = "tlf-video";
        v.src = url;
        v.controls = true;
        v.playsInline = true;
        v.preload = "metadata";
        v.setAttribute("playsinline", "");
        v.setAttribute("webkit-playsinline", "");
        wrap.appendChild(v);
      } else {
        var a = document.createElement("a");
        a.className = "tlf-thumb";
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener";
        a.setAttribute("aria-label", "查看图片 " + (x.name || ""));
        var im = document.createElement("img");
        im.src = url;
        im.alt = x.name || "图片";
        im.loading = "lazy";
        im.decoding = "async";
        im.addEventListener("error", function () {
          im.style.display = "none";
          a.appendChild(el("span", "tlf-att__sub", "图片加载失败"));
        });
        a.appendChild(im);
        wrap.appendChild(a);
      }
    });
    return wrap;
  }

  function messageRow(m, prevTs, prevBy) {
    var ts = Number(m.ts || 0);
    var frag = [];
    if (!prevTs || ts - prevTs > 5 * 60 * 1000) frag.push(el("div", "tlf-time", fmtTime(ts)));
    if (m.recalled) {
      frag.push(el("div", "tlf-recall", m.by === "t" ? "对方撤回了一条消息" : "你撤回了一条消息"));
      return frag;
    }
    var by = m.by === "t" ? "t" : "u";
    var row = el("div", "tlf-row " + (by === "t" ? "is-t" : "is-u"));
    if (by === "t") {
      var ava = el("span", "tlf-ava" + (prevBy === "t" ? " is-ghost" : ""), "TL");
      ava.setAttribute("aria-hidden", "true");
      row.appendChild(ava);
    }
    if (by === "u" && canRecall(m)) {
      var undo = el("button", "tlf-undo", state.recalling[m.id] ? "撤回中…" : "撤回");
      undo.type = "button";
      undo.setAttribute("aria-label", "撤回这条消息");
      undo.disabled = !!state.recalling[m.id];
      undo.addEventListener("click", function () { recallMessage(m.id); });
      row.appendChild(undo);
    }
    var media = (m.media && m.media.length) ? m.media : [];
    var text = String(m.text == null ? "" : m.text);
    var bcls = "tlf-bubble";
    if (media.length) bcls += (text ? " has-media" : " tlf-media-only");
    var b = el("div", bcls);
    if (media.length) b.appendChild(mediaNode(media));
    if (text) {
      if (media.length) b.appendChild(el("span", "tlf-mtext", text));
      else b.textContent = text;
    }
    row.appendChild(b);
    frag.push(row);
    return frag;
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
      var frag = messageRow(m, prevTs, prevBy);
      frag.forEach(function (n) { body.appendChild(n); });
      if (!m.recalled) {
        prevBy = m.by === "t" ? "t" : "u";
        prevTs = Number(m.ts || 0);
      }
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
    if (els.attach && !logged) els.attach.hidden = true;
    updateSendState();
  }

  function render(keepScroll) {
    if (!els.body) return;
    var body = els.body;
    var nearBottom = (body.scrollHeight - body.scrollTop - body.clientHeight) < 48;
    var top = body.scrollTop;
    renderBody();
    renderChrome();
    renderAttach();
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
    var anyUp = state.attach.some(function (a) { return a.status === "up"; });
    var ready = state.attach.filter(function (a) { return a.status === "done"; }).length;
    els.send.disabled = state.sending || anyUp || over || (!v && !ready);
    els.send.classList.toggle("is-busy", state.sending || anyUp);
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
        if (r.data.recallMs) state.recallMs = Number(r.data.recallMs) || 120000;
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
      state.recalling = {};
      state.messages = [];
      state.attach.forEach(function (a) { if (a.url) { try { URL.revokeObjectURL(a.url); } catch (e) {} } });
      state.attach = [];
      if (els.input) els.input.value = "";
      renderAttach();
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

    // 附件预览条
    var attachBox = el("div", "tlf-attach");
    attachBox.hidden = true;
    panel.appendChild(attachBox);

    // 输入区
    var compose = el("div", "tlf-compose");
    compose.hidden = true;

    var file = document.createElement("input");
    file.type = "file";
    file.accept = ACCEPT;
    file.multiple = true;
    file.hidden = true;
    file.tabIndex = -1;
    file.setAttribute("aria-hidden", "true");
    file.addEventListener("change", function () {
      if (file.files && file.files.length) pickFiles(file.files);
    });
    compose.appendChild(file);

    var plus = el("button", "tlf-plus");
    plus.type = "button";
    plus.title = "发送图片或视频";
    plus.setAttribute("aria-label", "发送图片或视频");
    plus.innerHTML = ICON_PLUS;
    plus.addEventListener("click", function () {
      if (!state.token) { openLogin(); return; }
      try { file.click(); } catch (e) {}
    });
    compose.appendChild(plus);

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
    input.addEventListener("paste", function (e) {
      // 支持直接粘贴截图 / 复制的图片
      var cd = e.clipboardData;
      if (!cd || !cd.items) return;
      var files = [];
      for (var i = 0; i < cd.items.length; i++) {
        var it = cd.items[i];
        if (it && it.kind === "file") {
          var f = it.getAsFile && it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        pickFiles(files);
      }
    });
    field.appendChild(input);
    compose.appendChild(field);

    var send = el("button", "tlf-send");
    send.type = "button";
    send.disabled = true;
    send.setAttribute("aria-label", "发送");
    send.innerHTML = ICON_SEND;
    send.addEventListener("click", function () { submit(); });
    compose.appendChild(send);
    panel.appendChild(compose);

    root.appendChild(panel);
    document.body.appendChild(root);

    els.root = root;
    els.fab = fab;
    els.panel = panel;
    els.headSub = headSub;
    els.body = body;
    els.attach = attachBox;
    els.compose = compose;
    els.input = input;
    els.send = send;
    els.file = file;
    els.plus = plus;

    function submit() {
      if (!state.token) { openLogin(); return; }
      var v = input ? input.value : "";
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
