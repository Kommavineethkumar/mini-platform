// Find pages by what they said (Labs; core/pageWordsKeep.ts reads the answer): asked of the page in front once the person has been
// on it for a moment. Answers with yes or no only, never with anything the page says or a person typed: whether a box for a
// password, a code or a card shows, whether the page looks like it is about one person, whether it says it is an article, and how
// far it is scrolled. Changes nothing. Runs in a page that may be hostile, so every walk is bounded and every answer is checked.
(() => {
  const out = { url: String(location.href), box: false, hiddenBox: false, leave: false, editor: false, inbox: false, article: false, noCopy: false, scrolled: false };
  let budget = 40000;
  const SECRET = /(^|[^a-z])(otp|totp|one-?time-?(code|password)|verification-?code|security-?code|passcode|2fa|mfa|cvv|cvc|csc|card-?number)([^a-z]|$)/i;
  const FILL = /\b(one-time-code|current-password|new-password|cc-number|cc-csc)\b/i;
  const LEAVE_LINK = /(log|sign)[-_]?(out|off)\b|abmelden|deconnexion|cerrar-?sesion/i;
  const LEAVE_WORDS = /^(sign out|log ?out|log off|abmelden|ausloggen|se déconnecter|déconnexion|cerrar sesión|esci|sair|uitloggen|logga ut|log ud|logg ut|wyloguj( się)?|çıkış yap|выйти|ログアウト|サインアウト|退出登录|登出|로그아웃|लॉग ?आउट( करें)?|வெளியேறு|வெளியேறவும்)$/i;
  const shows = (el) => {
    try {
      if (!el.getClientRects().length) return false;
      const s = (el.ownerDocument.defaultView || window).getComputedStyle(el);
      return s.visibility !== "hidden" && s.opacity !== "0";
    } catch { return true; }
  };
  const attr = (el, name) => { const v = el.getAttribute(name); return typeof v === "string" ? v.slice(0, 300) : ""; };
  const look = (root, depth) => {
    const all = root.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      if (--budget < 0) return;
      const el = all[i], tag = el.tagName;
      if (tag === "INPUT") {
        const kind = attr(el, "type").toLowerCase();
        if (!el.disabled && kind !== "hidden" && (kind === "password" || FILL.test(attr(el, "autocomplete")) || SECRET.test(`${attr(el, "name")} ${attr(el, "id")}`))) {
          if (shows(el)) out.box = true; else out.hiddenBox = true;
        }
      } else if (tag === "A" || tag === "BUTTON") {
        if (!out.leave) {
          const words = (el.textContent || "").slice(0, 60).replace(/\s+/g, " ").trim();
          out.leave = LEAVE_WORDS.test(words) || LEAVE_WORDS.test(attr(el, "aria-label").trim()) || (tag === "A" && LEAVE_LINK.test(attr(el, "href")));
        }
      } else if (tag === "IFRAME" || tag === "FRAME") {
        if (depth < 8) { let d = null; try { d = el.contentDocument; } catch { d = null; } if (d) look(d, depth + 1); }
      }
      if (!out.editor && (/^(|true|plaintext-only)$/i.test(el.getAttribute("contenteditable") ?? "no") || (attr(el, "role") === "textbox" && tag !== "INPUT" && tag !== "TEXTAREA")) && shows(el)) out.editor = true;
      if (el.shadowRoot && depth < 8) look(el.shadowRoot, depth + 1);
    }
  };
  try {
    out.scrolled = (window.scrollY || document.documentElement.scrollTop || 0) > 240;
    const title = String(document.title).slice(0, 300);
    out.inbox = /^\s*\(\d+\+?\)|\(\d+\+?\)\s*([-–—|·]|$)/.test(title) || /(^|[^\p{L}])(inbox|posteingang|boîte de réception|bandeja de entrada|caixa de entrada|posta in arrivo|postvak in|входящие|受信トレイ|收件箱|받은편지함|इनबॉक्स)([^\p{L}]|$)/iu.test(title);
    for (const m of [...document.querySelectorAll("meta")].slice(0, 200)) {
      const name = (attr(m, "property") || attr(m, "name")).toLowerCase(), value = attr(m, "content").toLowerCase();
      if ((name === "og:type" && value === "article") || name === "article:published_time") out.article = true;
      if ((name === "robots" || name === "googlebot") && /\b(noarchive|none)\b/.test(value)) out.noCopy = true;
    }
    for (const s of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) {
      if (/"@type"\s*:\s*(\[[^\]]{0,200})?"[a-z]*(article|blogposting)"/i.test((s.textContent || "").slice(0, 200000))) out.article = true;
    }
    look(document, 0);
    // Not looked over to the end: what was not seen may ask for a password, so it counts as one that is out of sight.
    if (budget < 0) out.hiddenBox = true;
  } catch { return null; }
  return out;
})()
