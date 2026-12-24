// The page side of Hide parts of a site (Labs, `labsHideParts`; docs/design/hide-parts.md). It runs in the page itself, so it is plain
// JavaScript with no imports; core/hideParts.ts sends its text and checks every answer.
//
// It hides only what the person pointed at. Nothing is removed: a part gets one mark, and one style sheet, for the screen and not for
// paper, puts marked parts away. On the next visit a part is looked for by what the site itself calls it and by its words. When that
// does not fit exactly one part, nothing is hidden. What a person needs (the main content, a password, a payment, the "no" of a
// cookie notice, a wall that asks to subscribe or sign in) is never hidden, also when a part turns into it later.
((key, opt, W) => {
  if (window[key]) return true;

  const MARK = "data-mini-hidden", MAX_PARTS = 40, MAX_TAGS = 4000, CLOSE = 24, WORDS = 60, MAX_LOOKS = 4000;
  const TYPED = "input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox]";
  const MUTE = /^(?:script|style|noscript|template)$/;
  const root = document.documentElement;
  const cut = (v, n) => String(v ?? "").slice(0, n);
  const low = (v) => cut(v, 4000).normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  const any = (...p) => new RegExp(p.join("|").normalize("NFC"), "iu");

  // ------------------------------------------------------------------ words that keep a part on the page

  /** Asks for a subscription or an account in so many words. */
  const ASKS = any(
    "(?:subscribe|sign up|sign in|log ?in|register|create (?:an|a free) account|join)(?: now| today| for free)? (?:to|and) (?:continue|keep|read|unlock|access|see|view)", "already (?:a|an) (?:subscriber|member)", "(?:for|to) subscribers only", "subscriber-?only", "to continue reading", "unlock (?:this|the full|full|unlimited)", "(?:free )?articles? (?:left|remaining) this month", "become a (?:member|subscriber)",
    "jetzt (?:abonnieren|weiterlesen|registrieren)", "(?:nur )?für abonnenten", "bereits (?:abonnent|kunde)", "um weiterzulesen", "anmelden,? um", "(?:réservé|réservée) aux abonnés", "déjà abonné", "pour (?:lire la suite|continuer)", "abonnez-vous", "suscríbete (?:para|y)", "solo para suscriptores", "ya eres suscriptor", "para seguir leyendo", "abbonati per", "sei già abbonato", "per continuare a leggere", "assine para", "já é assinante", "para continuar lendo", "exclusivo para assinantes", "abonneer (?:je|u) om", "al abonnee", "om verder te lezen", "tylko dla subskrybentów", "sadece aboneler", "только для подписчиков", "この記事は(?:有料)?会員限定", "会員限定", "続きを読むには", "订阅后", "登录后", "पढ़ना जारी रखने", "सदस्यता लें",
  );
  /** The same, less plainly: it counts only for a part that lies over the page. */
  const HINTS = any(
    "\\bsubscri(?:be|ption)", "\\bsign ?in\\b", "\\blog ?in\\b", "create (?:an|your|a free) account", "\\bfree trial\\b", "per (?:month|week|year)", "\\babonnieren", "\\babonnement", "\\banmelden\\b", "\\beinloggen", "s'abonner", "se connecter", "suscrib", "iniciar sesión", "abbona", "\\baccedi\\b", "\\bassin(?:e|ar|atura)\\b", "\\bentrar\\b", "inloggen", "abonneren", "zaloguj", "subskryb", "войти", "подпис", "giriş yap", "abone ol", "ログイン", "有料", "登录", "订阅", "लॉग ?इन",
  );
  const LETTERS = any("newsletter", "infolettre", "boletín", "nyhetsbrev", "nyhedsbrev", "メールマガジン", "(?:in|to) your inbox", "email updates", "\\d ?% (?:off|discount|rabatt)");
  const PAID = any("per (?:month|week|year)", "free trial", "sign ?in", "log ?in\\b", "anmelden", "se connecter", "iniciar sesión", "accedi", "inloggen");
  const WALL_NAME = /pay-?wall|reg-?wall|meter(?:ed)?-?wall|(?:^|[\s_-])tp-(?:modal|container|backdrop)|tinypass|piano\.io|poool|zephr|(?:subscri(?:be|ption)|log-?in|sign-?in)[-_]?(?:wall|modal|overlay|gate|popup)/i;
  const PAY_FRAME = /^https:\/\/(?:[\w-]+\.)*(?:stripe\.com|adyen\.com|braintreegateway\.com|paypal\.com|checkout\.com|squareup\.com|klarna\.com|razorpay\.com|worldpay\.com|mollie\.com|pay\.google\.com)\//i;
  const CONSENT_NAME = /onetrust|cookiebot|cybot|usercentrics|didomi|qc-cmp|trustarc|truste|sp_message|cookieyes|\bcky-|cmplz|iubenda|klaro|borlabs|\bcmp\b|cookie-?(?:banner|notice|consent|bar|law)|consent-?(?:banner|manager|modal|dialog|frame)?\b/i;
  const PASS = "input[type=password],[autocomplete*=password],[autocomplete=one-time-code]";
  const CARD = /card[-_ ]?(?:number|no\b|cvc|cvv)|\b(?:cvc|cvv|iban)\b/i;

  // ------------------------------------------------------------------ what a part looks like

  const all = (el, sel, max = 200) => { try { return Array.prototype.slice.call(el.querySelectorAll(sel), 0, max); } catch { return []; } };
  const fits = (el, sel) => { try { return el.matches(sel); } catch { return false; } };
  const styleOf = (el) => window.getComputedStyle(el);
  /** What a part says, without what somebody types and without asking for a layout. */
  function says(el, n) {
    if (el.closest?.(TYPED)) return "";
    let out = "", seen = 0;
    const walk = document.createTreeWalker(el, 5, { acceptNode: (x) => (x.nodeType === 3 ? 1 : MUTE.test(x.localName) || fits(x, TYPED) ? 2 : 3) });
    for (let t = walk.nextNode(); t && out.length < n && seen++ < 3000; t = walk.nextNode()) { const s = cut(t.nodeValue, n * 2).replace(/\s+/g, " "); if (s.trim()) out += (out && !out.endsWith(" ") ? " " : "") + s; }
    return cut(out.replace(/\s+/g, " ").trim(), n);
  }
  /** Numbers change from day to day ("3 new messages"), so they count as any number. */
  const plain = (s) => low(s).replace(/\d+/g, "#");
  const headOf = (el) => { const h = all(el, "h1,h2,h3,h4,h5,h6,[role=heading],legend,strong", 1)[0]; return h ? says(h, WORDS) : ""; };
  const nameOf = (el) => cut(el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt"), WORDS).replace(/\s+/g, " ").trim();

  /** A word a person would write in a class name, not one a build tool made. */
  function word(t) {
    if (!t || t.length > 24) return false;
    if (/^\d{1,2}$/.test(t)) return true;
    if (/\d/.test(t)) return /^[a-z]{2,}\d{1,2}$/i.test(t) && /[aeiouy]/i.test(t);
    if (t.length <= 3) return t === t.toLowerCase();
    const turns = (t.match(/[a-z][A-Z]/g) || []).length;
    if (!/[aeiouy]/i.test(t) || turns > 3 || /[A-Z]{2,}[a-z]+[A-Z]/.test(t)) return false;
    if (turns && t.split(/(?=[A-Z])/).some((x) => x.length < 3)) return false;
    return !/[bcdfghjklmnpqrstvwxz]{5,}/i.test(t);
  }
  /** Beginnings that build tools give to names they make up. */
  const TOOLS = /^(?:css|sc|jsx|jss|tss|emotion|svelte|astro|makeStyles|ember|radix)$/i;
  /** A name as [steady name, steady beginning]: one of them, or neither. */
  function steady(name) {
    if (!name || name.length > 80) return ["", ""];
    const parts = name.split(/([-_:]+)/), good = [];
    if (parts.length > 1 && TOOLS.test(parts[0])) return ["", ""];
    for (let i = 0; i < parts.length; i += 2) { if (!word(parts[i]) && parts[i] !== "") break; good.push(parts[i], parts[i + 1] || ""); }
    if (good.length >= parts.length) return [name, ""];
    const stem = good.join("");
    return stem.replace(/[-_:]/g, "").length >= 4 ? ["", stem] : ["", ""];
  }
  function classesOf(el) {
    const cls = [], stems = [], list = el.classList || [];
    for (let i = 0; i < list.length && i < 30; i++) { const [c, s] = steady(list[i]); if (c && cls.length < 6) cls.push(c); if (s && stems.length < 4 && !stems.includes(s)) stems.push(s); }
    return { cls, stems };
  }
  const idOf = (el) => steady(cut(el.id, 81))[0];
  const TESTS = ["data-testid", "data-test", "data-qa", "data-component", "data-widget", "data-module"];
  const attrsOf = (el) => TESTS.map((n) => [n, cut(el.getAttribute(n), 60)]).filter((x) => x[1] && steady(x[1])[0]).slice(0, 2);
  const srcOf = (el) => { const f = el.localName === "iframe" ? el : all(el, "iframe[src]", 1)[0]; try { const u = f && new URL(f.src, location.href); return u && /^https?:$/.test(u.protocol) ? cut(u.host, 100) : ""; } catch { return ""; } };
  const nthOf = (el) => { let n = 1; for (let s = el.previousElementSibling; s && n < 999; s = s.previousElementSibling) if (s.localName === el.localName) n++; return n; };
  function upOf(el) {
    const out = [];
    for (let p = el.parentElement; p && p !== document.body && p !== root && out.length < 4; p = p.parentElement) { const c = classesOf(p); out.push({ tag: p.localName, id: idOf(p), cls: c.cls.slice(0, 3), stems: c.stems.slice(0, 2) }); }
    return out;
  }
  /** Laid over the page ("over"), sticking to an edge ("sticky") or part of its flow. */
  function layOf(el) {
    for (let n = el, i = 0; n && n !== document.body && n !== root && i < 5; n = n.parentElement, i++) { const p = styleOf(n).position; if (p === "fixed") return "over"; if (p === "sticky" || p === "-webkit-sticky") return "sticky"; }
    if (fits(el, ":modal")) return "over";
    return styleOf(el).position === "absolute" && covers(el) >= 0.5 ? "over" : "flow";
  }
  function seen(el) {
    const r = el.getBoundingClientRect(), w = window.innerWidth || 1, h = window.innerHeight || 1;
    const x = Math.max(0, r.left), y = Math.max(0, r.top), x2 = Math.min(w, r.right), y2 = Math.min(h, r.bottom);
    return x2 > x && y2 > y ? { x: x / w, y: y / h, w: (x2 - x) / w, h: (y2 - y) / h } : null;
  }
  const covers = (el) => { const b = seen(el); return b ? b.w * b.h : 0; };

  function describe(el) {
    const { cls, stems } = classesOf(el), d = { tag: el.localName, id: idOf(el), cls, stems, attrs: attrsOf(el), role: cut(el.getAttribute("role"), 30), name: nameOf(el), head: headOf(el), words: says(el, WORDS), src: srcOf(el), nth: nthOf(el), up: upOf(el), lay: layOf(el), one: false };
    d.one = cls.length + stems.length > 0 && like(el.localName).filter((x) => called(x, d)).length === 1;
    return d;
  }

  // ------------------------------------------------------------------ finding a part again

  const like = (tag) => Array.prototype.slice.call(document.getElementsByTagName(tag), 0, MAX_TAGS);
  const share = (a, b) => { const x = new Set(plain(a).split(" ")), y = new Set(plain(b).split(" ")); let n = 0; for (const t of x) if (y.has(t)) n++; return n / Math.max(x.size, y.size, 1); };
  const starts = (el, stem) => { for (const c of el.classList) if (c.startsWith(stem)) return true; return false; };

  /** It has every class name of the description. */
  const called = (el, d) => d.cls.every((c) => el.classList.contains(c)) && d.stems.every((s) => starts(el, s));

  /**
   * How well an element fits by its names: [points, points it could have, whether something of its own says that it is the one].
   * A name it shares with its neighbours (a card in a list) and its place are no proof.
   */
  function byName(el, d, lone) {
    let got = 0, of = 0, own = false;
    const give = (w, part, mine) => { of += w; got += w * part; if (mine && part >= 0.5) own = true; };
    if (d.id) { const id = idOf(el); give(6, id === d.id ? 1 : 0, true); if (id && id !== d.id) got -= 2; }
    for (const [n, v] of d.attrs) give(4, el.getAttribute(n) === v ? 1 : 0, true);
    if (d.cls.length) { const same = d.cls.filter((c) => el.classList.contains(c)).length / d.cls.length; give(3, same, false); }
    if (d.stems.length) give(3, d.stems.filter((s) => starts(el, s)).length / d.stems.length, false);
    if (d.one) give(3, lone && called(el, d) ? 1 : 0, true);
    if (d.role) give(1, el.getAttribute("role") === d.role ? 1 : 0, false);
    let p = el.parentElement;
    for (const u of d.up) {
      let v = 0;
      if (p && p !== document.body && p.localName === u.tag) {
        const named = u.id || u.cls.length || u.stems.length, node = p;
        v = !named ? 0.6 : (u.id && node.id === u.id) || u.cls.some((c) => node.classList.contains(c)) || u.stems.some((s) => starts(node, s)) ? 1 : 0;
      }
      give(0.8, v, false);
      p = p && p !== document.body ? p.parentElement : null;
    }
    give(0.8, nthOf(el) === d.nth ? 1 : 0, false);
    return [got, of, own];
  }
  function byWords(el, d, was) {
    let [got, of, own] = was;
    const give = (w, part) => { of += w; got += w * part; if (part >= 0.5) own = true; };
    const near = (a, b) => { const s = plain(a) === plain(b) ? 1 : share(a, b); return s >= 0.5 ? s : 0; };
    if (d.name) give(3, near(nameOf(el), d.name));
    if (d.head) give(3, near(headOf(el), d.head));
    if (d.words && d.words !== d.head) give(3, near(says(el, WORDS), d.words));
    if (d.src) give(3, srcOf(el) === d.src ? 1 : 0);
    if (!el.hasAttribute(MARK) && d.lay !== "flow") { const at = styleOf(el).display === "none" ? "" : layOf(el); if (at) { of += 1.5; got += at === d.lay ? 1.5 : 0; } }
    return { el, got, of, own };
  }
  /** The one element that fits a description, or why there is none. */
  function find(d) {
    let list = like(d.tag).filter((el) => el !== document.body && !fits(el, "html,head,body"));
    const lone = d.one && list.filter((el) => called(el, d)).length === 1;
    list = list.map((el) => ({ el, by: byName(el, d, lone) })).sort((a, b) => b.by[0] - a.by[0]).slice(0, CLOSE).map((x) => byWords(x.el, d, x.by));
    const best = list.filter((x) => x.own && x.got >= 4 && x.got / x.of >= 0.6).sort((a, b) => b.got - a.got)[0];
    if (!best) return { why: "missing" };
    // Another that comes close counts also when it would not do by itself.
    if (list.some((x) => x !== best && x.own && best.got - x.got < 1)) return { why: "many" };
    return { el: best.el };
  }

  // ------------------------------------------------------------------ what is never hidden

  const TEXT = "p,li,h1,h2,h3,td,dd,blockquote,pre";
  const bulk = (el) => { let n = 0; for (const x of all(el, TEXT, 3000)) n += (x.textContent || "").length; return n + (fits(el, TEXT) ? (el.textContent || "").length : 0); };
  const drawn = (el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  /** A part and what its open shadow roots draw. */
  function trees(el) {
    const out = [el];
    for (let i = 0; i < out.length && out.length < 20; i++) { const from = out[i]; for (const x of (from.nodeType === 1 ? [from] : []).concat(all(from, "*", 1500))) if (x.shadowRoot && out.length < 20 && !out.includes(x.shadowRoot)) out.push(x.shadowRoot); }
    return out;
  }
  const inside = (el, sel, max) => (fits(el, sel) ? [el] : []).concat(...trees(el).map((t) => all(t, sel, max)));
  /** What a part says, with what its open shadow roots say. */
  const saysAll = (el, n) => cut(trees(el).map((t) => says(t, n)).join(" "), n);
  const passes = (el) => inside(el, PASS, 50);
  const cards = (el) => inside(el, "input,select", 200).filter((x) => /^(?:.* )?cc-/i.test(x.getAttribute("autocomplete") || "") || CARD.test(`${x.getAttribute("name")} ${x.id} ${x.getAttribute("aria-label")}`));
  const secrets = (el) => passes(el).length + cards(el).length;
  const namesOf = (el) => { const out = []; for (let n = el, i = 0; n && n !== document.body && i < 3; n = n.parentElement, i++) out.push(n.id, n.getAttribute("class")); for (const f of inside(el, "iframe", 8)) out.push(f.id, f.getAttribute("class"), f.getAttribute("src"), f.getAttribute("title")); return cut(out.filter(Boolean).join(" "), 3000); };
  /** A wall that asks to subscribe, to pay or to sign in. A newsletter box is not one. */
  function wall(el) {
    const said = saysAll(el, 3000);
    if (ASKS.test(said)) return true;
    if (LETTERS.test(said) && !PAID.test(said)) return false;
    return WALL_NAME.test(namesOf(el)) || (HINTS.test(said) && layOf(el) === "over" && covers(el) >= 0.25);
  }
  /** What lies over the page now, from the front: the outermost part of each layer. */
  function layers() {
    const out = [], w = window.innerWidth, h = window.innerHeight;
    if (!document.elementsFromPoint) return out;
    for (const [x, y] of [[0.5, 0.5], [0.5, 0.2], [0.5, 0.8], [0.2, 0.5], [0.8, 0.5]]) {
      for (const hit of Array.prototype.slice.call(document.elementsFromPoint(w * x, h * y), 0, 20)) {
        let top = null;
        for (let n = hit; n && n !== document.body && n !== root; n = n.parentElement) if (/^(?:fixed|absolute)$/.test(styleOf(n).position)) top = n;
        if (top && !out.includes(top) && covers(top) >= 0.08) out.push(top);
      }
    }
    return out;
  }
  const label = (el) => low(el.textContent || el.value || el.getAttribute("aria-label")).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  function notice(el) {
    const said = saysAll(el, 6000), named = CONSENT_NAME.test(namesOf(el));
    if (!named && (!W.ABOUT.test(said) || (layOf(el) === "flow" && says(document.body, 9000).length <= said.length * 1.2))) return false;
    const labels = inside(el, "button,[role=button],input[type=button],input[type=submit],a", 200).map(label).filter((t) => t && t.length <= 90);
    // A consent tool's box that can't be read may well have a no in it.
    return labels.length ? labels.some((t) => W.NO.test(t) || W.NO_HERE.test(t) || (W.MORE.test(t) && W.ALSO.test(said))) : named;
  }
  /** Why this part must stay, or "". */
  function keeps(el) {
    if (el === root || el === document.body || fits(el, "html,head,body,main,[role=main]") || all(el, "main,[role=main]", 1).length) return "main";
    if (passes(el).some(drawn)) return "password";
    if (cards(el).some(drawn) || inside(el, "iframe", 20).some((f) => PAY_FRAME.test(f.src || ""))) return "pay";
    if (notice(el)) return "notice";
    if (wall(el)) return "asks";
    const over = layOf(el) === "over", much = covers(el);
    // The dimmed ground behind a wall, and a wall Mini can't read, are part of the wall.
    if (over && much >= 0.4 && says(el, 200).length < 20) {
      if (layers().some((l) => l !== el && !l.contains(el) && wall(l))) return "asks";
      if (inside(el, "iframe", 8).some((f) => covers(f) >= 0.2 && !readable(f))) return "closed";
    }
    // Text elsewhere that is plainly the page: then this is not it, however long it is.
    const other = Array.prototype.slice.call(document.querySelectorAll("main,[role=main],article,h1"), 0, 60).some((x) => !el.contains(x) && !x.closest(`[${MARK}]`));
    const whole = bulk(document.body), mine = bulk(el);
    if (whole >= 400 ? mine / whole > (other ? 0.85 : 0.5) : !other && says(document.body, 4000).length > 200 && says(el, 4000).length / says(document.body, 4000).length > 0.6) return "main";
    if (!over && !other) { const r = el.getBoundingClientRect(), W2 = Math.max(root.scrollWidth, 1), H2 = Math.max(root.scrollHeight, 1); if ((r.width * r.height) / (W2 * H2) > 0.6) return "big"; }
    if (over && much >= 0.6 && whole - mine < 100 && says(document.body, 4000).length - says(el, 4000).length < 100) return "big";
    return "";
  }
  const readable = (f) => { try { return !!f.contentDocument; } catch { return false; } };

  // ------------------------------------------------------------------ putting parts away

  /** @type {{ id: string, d: any, el: Element | null, state: string, why: string, wall: boolean, asked: number, size: number, child: Element[], forced: string | null | undefined, dialog: any }[]} */
  let parts = [];
  let mode = "on", freed = false, looks = 0, spent = 0, timer = 0, stopped = false, nudges = 0;
  const began = Date.now();
  const AWAY = "display:none!important";
  // Still there for a reader of the page (an agent), and not for the eye or the pointer.
  const ASIDE = "position:fixed!important;left:0!important;top:0!important;opacity:0!important;pointer-events:none!important;transition:none!important;animation:none!important";
  let sheet = null, tagged = null;
  function draw() {
    const css = mode === "off" || stopped ? "" : `@media screen{[${MARK}]{${mode === "aside" ? ASIDE : AWAY}}${freed ? "html{overflow:auto!important}body{overflow:visible!important;position:static!important}" : ""}}`;
    try {
      if (!sheet && !tagged) sheet = new CSSStyleSheet();
      if (sheet) { sheet.replaceSync(css); const list = Array.prototype.slice.call(document.adoptedStyleSheets); if (!list.includes(sheet)) document.adoptedStyleSheets = [...list, sheet]; }
    } catch { sheet = null; if (!tagged) tagged = document.createElement("style"); }
    if (tagged) { tagged.textContent = css; if (!tagged.isConnected) (document.head || root).appendChild(tagged); }
    for (const p of parts) force(p);
  }
  /** A widget may insist on being shown in its own style attribute: only the same attribute can answer that. */
  function force(p) {
    const el = p.el;
    if (!el?.isConnected) return;
    if (p.forced !== undefined) { if (p.forced === null) el.removeAttribute("style"); else el.setAttribute("style", p.forced); p.forced = undefined; }
    if (p.state !== "hidden" || mode === "off" || stopped || !el.style || !/!\s*important/i.test(el.getAttribute("style") || "")) return;
    if (!el.style.getPropertyPriority("display") && mode !== "aside") return;
    p.forced = el.getAttribute("style");
    for (const rule of (mode === "aside" ? ASIDE : AWAY).split(";")) { const [n, v] = rule.split(":"); el.style.setProperty(n, v.replace("!important", ""), "important"); }
    insist.observe(el, { attributes: true, attributeFilter: ["style"] });
  }
  const insist = new MutationObserver(() => {
    if (nudges++ > 60) { insist.disconnect(); return; }
    for (const p of parts) if (p.state === "hidden" && p.forced !== undefined && p.el?.isConnected && mode === "on" && p.el.style.display !== "none") { p.forced = undefined; force(p); }
    insist.takeRecords();
  });
  const quiet = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return true; } };
  const hush = (el) => { for (const m of inside(el, "video,audio", 20)) try { m.pause(); } catch { /* not ready */ } };

  function put(p, el, slowly) {
    const box = seen(el);
    p.wall = layOf(el) === "over" && (!!box && box.w * box.h >= 0.6 || fits(el, ":modal"));
    p.el = el; p.state = "hidden"; p.why = ""; p.asked = secrets(el); p.size = sizeOf(el);
    // A dialog that holds the page still does so while it is open, seen or not.
    const dlg = fits(el, "dialog:modal") ? el : all(el, "dialog:modal", 1)[0];
    if (dlg) try { dlg.close(); p.dialog = dlg; } catch { /* stays open */ }
    const away = () => { if (p.el === el && p.state === "hidden") { el.setAttribute(MARK, ""); hush(el); force(p); free(); } };
    if (!slowly || !box || quiet() || !el.animate) { away(); return; }
    try {
      const s = styleOf(el), flat = layOf(el) === "flow" && /^(?:block|flex|grid|flow-root)$/.test(s.display);
      const from = { opacity: s.opacity, ...(flat ? { height: `${el.getBoundingClientRect().height}px`, marginTop: s.marginTop, marginBottom: s.marginBottom, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, minHeight: 0, overflow: "hidden", boxSizing: "border-box" } : { scale: "1" }) };
      const to = { opacity: 0, ...(flat ? { height: "0px", marginTop: 0, marginBottom: 0, paddingTop: 0, paddingBottom: 0, minHeight: 0, overflow: "hidden", boxSizing: "border-box" } : { scale: ".96" }) };
      const a = el.animate([from, to], { duration: 220, easing: "cubic-bezier(.3,0,.2,1)", fill: "forwards" });
      setTimeout(() => { away(); try { a.cancel(); } catch { /* gone */ } }, 230);
    } catch { away(); }
  }
  function back(p, slowly) {
    const el = p.el;
    p.state = "shown";
    if (el) {
      force(p); el.removeAttribute(MARK);
      if (p.dialog?.isConnected && !p.dialog.open) try { p.dialog.showModal(); } catch { /* stays closed */ }
      p.dialog = null;
      if (slowly && el.animate && !quiet() && drawn(el)) try { el.animate([{ opacity: 0 }, { opacity: styleOf(el).opacity }], { duration: 180, easing: "ease-out" }); } catch { /* at once */ }
    }
    free();
  }
  /** Give scrolling back only when a wall that covered the page is what was hidden, the page is held still, and no wall that asks for something is left. */
  function free() {
    const was = freed, held = parts.some((p) => p.state === "hidden" && p.wall);
    if (!held || !document.body) freed = false;
    else if (!freed) {
      const a = styleOf(root), b = styleOf(document.body), still = /hidden|clip/.test(`${a.overflowY} ${a.overflow} ${b.overflowY} ${b.overflow}`) || b.position === "fixed";
      const top = b.position === "fixed" ? -parseFloat(b.top) : 0;
      if (still && !layers().some((l) => !l.closest(`[${MARK}]`) && wall(l))) { freed = true; draw(); if (top > 0) try { window.scrollTo(0, top); } catch { /* at the top */ } }
    }
    if (was && !freed) draw();
  }

  // ------------------------------------------------------------------ looking

  /** Changes with what is in a part. */
  const sizeOf = (el) => (el.textContent || "").length + el.getElementsByTagName("*").length;
  function look() {
    if (stopped || looks++ > MAX_LOOKS) return;
    const t0 = performance.now();
    const taken = new Set();
    for (const p of parts) {
      try {
        if (p.state === "hidden" && p.el?.isConnected) {
          taken.add(p.el);
          // It may have turned into something the person needs.
          const size = sizeOf(p.el);
          if (size === p.size) continue;
          p.size = size;
          if (all(p.el, "main,[role=main]", 1).length) { back(p); p.state = "kept"; p.why = "main"; }
          else if (secrets(p.el) > p.asked) { back(p); const why = keeps(p.el); if (why) { p.state = "kept"; p.why = why; } else put(p, p.el); }
          else if (ASKS.test(saysAll(p.el, 3000))) { back(p); p.state = "kept"; p.why = "asks"; }
          continue;
        }
        if (p.state === "hidden") { p.el = null; p.forced = undefined; }
        const f = find(p.d);
        if (!f.el) { p.state = f.why; p.el = null; continue; }
        if (taken.has(f.el)) { p.state = "missing"; continue; }
        const why = keeps(f.el);
        if (why) { p.state = "kept"; p.why = why; p.el = f.el; continue; }
        put(p, f.el); taken.add(f.el);
      } catch { p.state = "missing"; p.el = null; }
    }
    spent += performance.now() - t0;
  }
  const settled = () => parts.every((p) => p.state === "hidden" && p.el?.isConnected);
  function changed() {
    if (stopped || !parts.length || mode === "off") return;
    // While the page arrives, look before it is drawn, so that nothing jumps. Later, or when looking is dear, take turns.
    if (!settled() && spent < 160 && (document.readyState === "loading" || Date.now() - began < 8000)) { look(); return; }
    if (!timer) timer = setTimeout(() => { timer = 0; look(); free(); }, Math.min(3000, (Date.now() - began < 60000 ? 250 : 1000) + spent / 4));
  }
  const watcher = new MutationObserver(changed), hold = new MutationObserver(() => { if (parts.some((p) => p.wall)) free(); });
  function ready() { if (stopped || !parts.length || mode === "off") return; for (const p of parts) { const f = p.state === "hidden" && p.el?.isConnected ? find(p.d) : null; if (f && f.why === "many" && !p.picked) { back(p); p.state = "many"; p.el = null; } } look(); free(); }
  const noPlay = (e) => { const t = e.target; if (t?.closest?.(`[${MARK}]`) && mode !== "off") try { t.pause(); } catch { /* not ready */ } };
  const paper = () => { for (const p of parts) if (p.forced !== undefined) { const k = mode; mode = "off"; force(p); mode = k; } }, screen = () => { for (const p of parts) force(p); };
  function watch(on) {
    watcher.disconnect(); hold.disconnect();
    if (!on) return;
    watcher.observe(document, { childList: true, subtree: true });
    hold.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
    if (document.body) hold.observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
  }

  // ------------------------------------------------------------------ what the Browser asks

  const at = (path) => { try { const el = document.querySelector(path); return el && el !== root && el !== document.body ? el : null; } catch { return null; } };
  const say = () => ({ host: location.host.toLowerCase(), mode, freed, parts: parts.map((p) => ({ id: p.id, state: p.state, ...(p.why ? { why: p.why } : {}) })) });
  function take(id, el, child) {
    const why = keeps(el);
    if (why) return { no: why };
    const d = describe(el), again = find(d);
    if (again.el !== el) return { no: "unsure" };
    const box = seen(el), kind = fits(el, "video") || all(el, "video", 1).length ? "video" : fits(el, "iframe") || all(el, "iframe", 1).length ? "frame" : fits(el, "img,svg,canvas,picture") || all(el, "img,svg,canvas", 1).length ? "picture" : "box";
    const p = { id, d, el: null, state: "", why: "", wall: false, asked: 0, size: -1, child, forced: undefined, dialog: null, picked: true };
    parts = parts.filter((x) => x.id !== id).concat(p).slice(-MAX_PARTS);
    draw(); watch(true); put(p, el, true);
    return { ok: true, part: { d, kind, box } };
  }
  const fresh = (x) => ({ id: x.id, d: x.d, el: null, state: "missing", why: "", wall: false, asked: 0, size: -1, child: [], forced: undefined, dialog: null });
  const tool = {
    set(list) {
      if (stopped) return null;
      const was = new Map(parts.map((p) => [p.id, p]));
      const next = list.slice(0, MAX_PARTS).map((x) => { const p = was.get(x.id); if (p && !p.picked && JSON.stringify(p.d) !== JSON.stringify(x.d)) return fresh(x); was.delete(x.id); return p || fresh(x); });
      for (const p of was.values()) if (p.state === "hidden") back(p, true);
      parts = next;
      watch(parts.length > 0); draw(); if (mode !== "off") look(); free();
      return say();
    },
    say, take: (id, path) => { const el = at(path); return el ? take(id, el, []) : { no: "gone" }; },
    /** The part around a hidden one, or the one inside it that it was widened from. */
    step(id, way) {
      const p = parts.find((x) => x.id === id), el = p?.el;
      if (!el?.isConnected) return { no: "gone" };
      const to = way > 0 ? el.parentElement : p.child[p.child.length - 1];
      if (!to?.isConnected || to === document.body || to === root) return { no: way > 0 ? "main" : "gone" };
      const kids = way > 0 ? [...p.child, el] : p.child.slice(0, -1);
      back(p); parts = parts.filter((x) => x !== p);
      const got = take(id, to, kids);
      if (!got.ok) { parts.push(p); put(p, el); }
      return got;
    },
    /** "on", "off" (the page as its site made it) or "aside" (hidden for the eye, there for a reader of the page). */
    show(m) { if (stopped) return null; if (m === "on" || m === "off" || m === "aside") { mode = m; draw(); if (m === "on") { look(); free(); } } return say(); },
    stop() {
      for (const p of parts) if (p.state === "hidden") back(p);
      stopped = true; freed = false; parts = []; watcher.disconnect(); hold.disconnect(); insist.disconnect(); clearTimeout(timer);
      if (sheet) try { document.adoptedStyleSheets = Array.prototype.filter.call(document.adoptedStyleSheets, (s) => s !== sheet); } catch { /* gone */ }
      tagged?.remove(); document.removeEventListener("DOMContentLoaded", ready); window.removeEventListener("load", ready); document.removeEventListener("play", noPlay, true);
      window.removeEventListener("beforeprint", paper); window.removeEventListener("afterprint", screen);
      delete window[key];
      return true;
    },
  };
  document.addEventListener("DOMContentLoaded", ready); window.addEventListener("load", ready); document.addEventListener("play", noPlay, true);
  window.addEventListener("beforeprint", paper); window.addEventListener("afterprint", screen);
  Object.defineProperty(window, key, { value: tool, configurable: true, enumerable: false });
  if (opt.mode === "off") mode = "off";
  return true;
})
