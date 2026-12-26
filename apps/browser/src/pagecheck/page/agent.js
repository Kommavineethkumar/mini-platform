// The page side of Page checks (Labs, `labsPageChecks`): one classic script, run in the page through `host.webview` eval, because
// the host has no page-to-app channel. It notes what the person does while a check is recorded, finds the same elements again
// while one is replayed, and answers small questions about them. It decides nothing: which match to trust, what to keep and what
// to say are core/*.ts, which also cleans everything this script answers, because a page can change any of it.
//
// Rules it keeps by itself, before anything leaves the page:
//  * the value of a password, card, one-time-code or secret-looking field is never read; only that the field was used;
//  * only events the person made count (`isTrusted`), so a page cannot write steps by clicking its own buttons;
//  * what it noted waits in sessionStorage, so a click that leaves the page at once is not lost, and goes when it is read.
//
// Loaded as text (`?raw`) and evaluated, so: no imports, no exports, nothing but this one global.
(() => {
  // biome-ignore lint/suspicious/noRedundantUseStrict: evaluated as a plain script, never as a module
  "use strict";
  const KEY = "__miniPageCheck", BUFFER = "__mini_page_check", VERSION = 2;
  if (window[KEY] && window[KEY].v === VERSION) return true;

  const DOC = `d${Math.random().toString(36).slice(2, 10)}`;
  const TEST_ATTRS = ["data-testid", "data-test-id", "data-test", "data-qa", "data-cy", "data-pw"];
  const NAME_MAX = 100, TEXT_MAX = 80, VALUE_MAX = 2000, SHOWN_MAX = 300, EVENTS_MAX = 200;
  const FIELD = "input,textarea,select,[contenteditable=''],[contenteditable=true],[role=textbox],[role=combobox],[role=searchbox],[role=spinbutton]";
  const ACTS = "a[href],area[href],button,summary,label,option,input,select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=checkbox],[role=radio],[role=switch],[role=treeitem],[role=gridcell][tabindex],[onclick]";
  const ROLE_CSS = {
    button: "button,summary,input[type=button],input[type=submit],input[type=reset],input[type=image],[role=button]",
    link: "a[href],area[href],[role=link]",
    textbox: "input,textarea,[contenteditable=''],[contenteditable=true],[role=textbox]",
    searchbox: "input[type=search],[role=searchbox]",
    combobox: "select,input[list],[role=combobox]",
    listbox: "select,[role=listbox]",
    checkbox: "input[type=checkbox],[role=checkbox]",
    radio: "input[type=radio],[role=radio]",
    switch: "[role=switch]",
    spinbutton: "input[type=number],[role=spinbutton]",
    slider: "input[type=range],[role=slider]",
    heading: "h1,h2,h3,h4,h5,h6,[role=heading]",
    img: "img,[role=img]",
    option: "option,[role=option]",
    row: "tr,[role=row]",
    listitem: "li,[role=listitem]",
    tab: "[role=tab]",
    dialog: "dialog,[role=dialog]",
    status: "output,[role=status]",
  };
  const INPUT_ROLE = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox" };
  const TAG_ROLE = { button: "button", summary: "button", textarea: "textbox", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", img: "img", option: "option", tr: "row", li: "listitem", dialog: "dialog", output: "status", table: "table", ul: "list", ol: "list", nav: "navigation", main: "main", p: "paragraph", td: "cell", form: "form" };

  // ------------------------------------------------------------------ small helpers
  // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn is missing in older engines
  const hasKey = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function norm(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function low(s) { return String(s == null ? "" : s).toLowerCase(); }
  function attr(el, n) { return el.getAttribute ? el.getAttribute(n) : null; }
  function tagOf(el) { return low(el.localName); }
  function typeOf(el) { return tagOf(el) === "input" ? low(attr(el, "type") || "text") : ""; }
  function quote(s) { return `"${String(s).replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}"`; }
  function parentOf(el) { return el.parentElement || (el.getRootNode?.().host) || null; }
  function holds(outer, el) { for (let p = el, i = 0; p && i < 400; p = parentOf(p), i++) if (p === outer) return true; return false; }
  function up(el, css) { for (let p = el, i = 0; p && i < 60; p = parentOf(p), i++) if (p.matches?.(css)) return p; return null; }
  function editable(el) { return !!el && (el.isContentEditable === true || /^(|true)$/.test(low(attr(el, "contenteditable") === null ? "no" : attr(el, "contenteditable")))); }
  function isText(el) {
    const t = tagOf(el);
    if (t === "textarea" || editable(el)) return true;
    return t === "input" && !/^(button|submit|reset|image|checkbox|radio|file|hidden)$/.test(typeOf(el));
  }

  /** The document and its open shadow roots. A closed one cannot be seen from here. Read once per call from the app. */
  let rootsNow = null;
  function roots() {
    if (rootsNow) return rootsNow;
    const out = [document];
    for (let i = 0; i < out.length && out.length < 300; i++) {
      const els = out[i].querySelectorAll("*");
      for (let j = 0; j < els.length; j++) if (els[j].shadowRoot) out.push(els[j].shadowRoot);
    }
    rootsNow = out;
    return out;
  }
  function every(css) {
    const out = [];
    roots().forEach((r) => {
      let got = [];
      try { got = r.querySelectorAll(css); } catch { got = []; }
      for (let i = 0; i < got.length && out.length < 5000; i++) if (got[i] !== layerHost) out.push(got[i]);
    });
    return out;
  }

  // ------------------------------------------------------------------ what is on screen
  function drawn(el) {
    if (!el.isConnected) return false;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.display !== "none";
    }
    return false;
  }
  function labelsOf(el) { try { return el.labels ? Array.prototype.slice.call(el.labels) : []; } catch { return []; } }
  /** A tick box drawn by its label (the real input is tiny or see-through) is used through the label, as a person would. */
  function face(el) {
    if (!/^(checkbox|radio)$/.test(typeOf(el))) return el;
    const r = el.getBoundingClientRect();
    if (drawn(el) && r.width >= 6 && r.height >= 6 && Number(getComputedStyle(el).opacity) > 0.05) return el;
    const l = labelsOf(el).filter(drawn)[0];
    return l || el;
  }
  function visible(el) { return drawn(face(el)); }
  function boxOf(el) { const r = face(el).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  function inView(b) { return b.x + b.w / 2 >= 0 && b.y + b.h / 2 >= 0 && b.x + b.w / 2 <= innerWidth && b.y + b.h / 2 <= innerHeight; }
  function bringIn(el) {
    const f = face(el);
    if (inView(boxOf(el))) return;
    try { f.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }); } catch { f.scrollIntoView(); }
  }
  function atPoint(x, y) {
    let el = document.elementFromPoint ? document.elementFromPoint(x, y) : null;
    for (let i = 0; el?.shadowRoot && i < 20; i++) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }
  /** Where to press an element, or what lies over it: the middle first, then four points around it. */
  function pressPoint(el) {
    let b = boxOf(el), f = face(el), over = null;
    const at = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]];
    for (let i = 0; i < at.length; i++) {
      const x = b.x + b.w * at[i][0], y = b.y + b.h * at[i][1], hit = atPoint(x, y);
      if (!hit) continue;
      if (holds(f, hit) || holds(el, hit)) return { x: x, y: y };
      if (holds(hit, f) && hit.matches?.(ACTS)) return { x: x, y: y };
      over = over || hit;
    }
    return over ? { over: nameOf(over) || contentOf(over).slice(0, 60) || "another part of the page" } : { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }

  // ------------------------------------------------------------------ names and roles
  function roleOf(el) {
    const r = low(attr(el, "role")).split(/\s+/)[0];
    if (r && r !== "none" && r !== "presentation") return r;
    const t = tagOf(el);
    if (t === "input") return el.hasAttribute("list") ? "combobox" : INPUT_ROLE[typeOf(el)] || "textbox";
    if (t === "a" || t === "area") return el.hasAttribute("href") ? "link" : "";
    if (t === "select") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (TAG_ROLE[t]) return TAG_ROLE[t];
    return editable(el) ? "textbox" : "";
  }
  function hiddenPart(el) {
    if (low(attr(el, "aria-hidden")) === "true" || el.hidden) return true;
    const t = tagOf(el);
    if (t === "script" || t === "style" || t === "noscript" || t === "template") return true;
    const cs = getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden";
  }
  /** The words inside an element, hidden parts left out, pictures by their alt text. Never what is typed in a field. */
  function contentOf(el, depth) {
    let out = "", d = depth || 0;
    if (d > 30) return "";
    const from = el.shadowRoot || el;
    for (let n = from.firstChild; n && out.length < 4000; n = n.nextSibling) {
      if (n.nodeType === 3) out += n.nodeValue;
      else if (n.nodeType === 1 && n !== layerHost && !hiddenPart(n)) {
        const t = tagOf(n);
        if (t === "input" || t === "textarea" || t === "select") continue;
        if (t === "slot") { const given = n.assignedNodes ? n.assignedNodes() : []; for (let i = 0; i < given.length; i++) out += given[i].nodeType === 3 ? given[i].nodeValue : given[i].nodeType === 1 ? ` ${contentOf(given[i], d + 1)} ` : ""; continue; }
        const said = attr(n, "aria-label") || (t === "img" ? attr(n, "alt") : "") || contentOf(n, d + 1);
        out += /^(b|i|em|strong|span|a|u|s|small|mark|code|sub|sup|abbr|time)$/.test(t) ? said : ` ${said} `;
      }
    }
    return norm(out);
  }
  function labelOf(el) {
    const by = attr(el, "aria-labelledby");
    if (by) {
      const root = el.getRootNode ? el.getRootNode() : document;
      const s = norm(by.split(/\s+/).map((id) => { const x = root.getElementById ? root.getElementById(id) : null; return x ? contentOf(x) : ""; }).join(" "));
      if (s) return s;
    }
    const al = norm(attr(el, "aria-label"));
    if (al) return al;
    return norm(labelsOf(el).map((l) => contentOf(l)).join(" "));
  }
  function nameOf(el) {
    const l = labelOf(el);
    if (l) return l;
    const t = tagOf(el), ty = typeOf(el);
    if (t === "input" && /^(button|submit|reset)$/.test(ty)) return norm(attr(el, "value")) || (ty === "submit" ? "Submit" : ty === "reset" ? "Reset" : "");
    if (t === "img" || ty === "image") return norm(attr(el, "alt") || attr(el, "title"));
    if (el.matches(FIELD)) return norm(attr(el, "title") || attr(el, "placeholder"));
    if (/^(button|link|heading|tab|menuitem|menuitemcheckbox|menuitemradio|option|checkbox|radio|switch|treeitem|status|cell|gridcell)$/.test(roleOf(el)) || t === "label") return contentOf(el) || norm(attr(el, "title"));
    return norm(attr(el, "title"));
  }

  // ------------------------------------------------------------------ what must never be read
  const wasPassword = new WeakSet();
  const SECRET_WORDS = [
    ["password", /pass\s?-?_?(word|code|phrase)|\bpwd\b|\bpasswd\b/i],
    ["code", /one.?time|\d.?digit (code|pin|number)|(log.?in|sign.?in|confirm\w*|access|email\w*|text\w*|authenticator|2.?step|two.?step|two.?factor) code|code (sent|was sent|from your (phone|app|email))|code (we|you)\b.{0,12}(sent|text|mail|receiv|got)|\botp\b|\btotp\b|\b2fa\b|\bmfa\b|verif\w* code|security code sent|auth\w* code|sms code/i],
    ["card", /card.?(number|no\b|num)|\bcc.?(num|number)|credit.?card|debit.?card|\bcvv\b|\bcvc\b|\bcsc\b|security.?code|expir\w* date|valid thru|\bmm ?\/ ?(yy|aa|jj)|\biban\b|sort.?code|routing.?number|account.?number/i],
    ["secret", /\bssn\b|social.?security|passport|national.?id|api.?key|secret|\btoken\b|private.?key|recovery (phrase|key|code)|seed phrase|\bpin\b/i],
  ];
  /** One box of a row of boxes for one character each: the usual shape of a code that was sent. */
  function codeBox(el) {
    if (tagOf(el) !== "input" || Number(attr(el, "maxlength")) !== 1 || !isText(el)) return false;
    for (let p = parentOf(el), i = 0; p && i < 4; p = parentOf(p), i++) if (p.querySelectorAll && p.querySelectorAll("input[maxlength='1']").length >= 4) return true;
    return false;
  }
  /** "Code" by itself says a sent code only on a short field for digits: not a voucher, not a postcode. */
  function shortCode(el, said) {
    const max = Number(attr(el, "maxlength"));
    return /\bcode\b/i.test(said) && !/post|zip|promo|discount|coupon|voucher|gift|country|area|product|colou?r|dial/i.test(said) && (/^(numeric|decimal)$/.test(low(attr(el, "inputmode"))) || /^(number|tel)$/.test(typeOf(el)) || /^(\[0-9\]|\\d)/.test(attr(el, "pattern") || "")) && (!max || (max >= 4 && max <= 10));
  }
  /** Do the digits in it pass the check every card number passes? */
  function cardIn(s) {
    const d = String(s || "").replace(/[\s.-]/g, "");
    if (!/^\d{13,19}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
    let sum = 0;
    for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
    return sum % 10 === 0;
  }
  /** Fields the check itself takes for private ones, whatever they are called. */
  const alsoPrivate = new WeakSet();
  function secretOf(el) {
    if (typeOf(el) === "password") { wasPassword.add(el); return "password"; }
    if (wasPassword.has(el)) return "password";
    if (alsoPrivate.has(el)) return "secret";
    const auto = low(attr(el, "autocomplete"));
    if (/password/.test(auto)) return "password";
    if (/one-time-code/.test(auto)) return "code";
    if (/(^|\s)cc-/.test(auto)) return "card";
    // Words run together in ids ("cardNumber", "card_number") are read as separate words.
    const said = [attr(el, "name"), attr(el, "id"), attr(el, "placeholder"), labelOf(el)].join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
    for (let i = 0; i < SECRET_WORDS.length; i++) if (SECRET_WORDS[i][1].test(said)) return SECRET_WORDS[i][0];
    if (codeBox(el) || shortCode(el, said)) return "code";
    return isText(el) && !editable(el) && cardIn(el.value) ? "card" : null;
  }

  // ------------------------------------------------------------------ finding an element again
  /** Ids a framework makes up on every load say nothing about the element. */
  function steadyId(id) {
    return !!id && id.length <= 48 && !/^[:«]|[:»]$|\d{3,}|^(ember|react|radix|headlessui|mui|yui|ext-gen|gwt|j_id|__|uid|cdk-)|[0-9a-f]{8}-?[0-9a-f]{4}|^[0-9]/i.test(id) && !(/[a-z]/.test(id) && /[A-Z]/.test(id) && /\d/.test(id));
  }
  function pathOf(el) {
    const parts = [];
    for (let p = el, i = 0; p && p.nodeType === 1 && i < 14; i++) {
      const t = tagOf(p);
      if (t === "html" || t === "body") { parts.unshift(t); break; }
      if (steadyId(p.id) && p !== el) { parts.unshift(`#${window.CSS && CSS.escape ? CSS.escape(p.id) : p.id}`); break; }
      let par = p.parentElement, n = 1, many = false;
      for (let s = p.previousElementSibling; s; s = s.previousElementSibling) if (tagOf(s) === t) { n++; many = true; }
      for (let a = p.nextElementSibling; a && !many; a = a.nextElementSibling) if (tagOf(a) === t) many = true;
      parts.unshift(t + (many ? `:nth-of-type(${n})` : ""));
      if (par) { p = par; continue; }
      const host = p.getRootNode?.().host;
      if (!host) break;
      parts.unshift(">>>");
      p = host;
    }
    return parts.join(" > ").replace(/ > >>> > /g, " >>> ").replace(/^>>> > /, "");
  }
  function byPath(path) {
    let from = [document], hops = String(path).split(" >>> ");
    for (let i = 0; i < hops.length; i++) {
      let next = [];
      for (let j = 0; j < from.length; j++) {
        const root = i === 0 ? from[j] : from[j].shadowRoot;
        if (!root) continue;
        try { next = next.concat(Array.prototype.slice.call(root.querySelectorAll(hops[i]), 0, 50)); } catch { return []; }
      }
      from = next;
    }
    return from;
  }
  const ROWS = "tr,li,[role=row],[role=listitem],[role=option],article";
  function rowOf(el) { const r = up(parentOf(el) || el, ROWS); return r && r !== el ? r : null; }
  /** Short words that tell one row from its neighbours, for "Delete, in the row Ada". */
  function rowWords(el) {
    const row = rowOf(el);
    if (!row?.parentElement) return "";
    const others = Array.prototype.filter.call(row.parentElement.children, (x) => x !== row).map((x) => contentOf(x));
    const leaves = row.querySelectorAll("*");
    for (let i = 0; i < leaves.length && i < 80; i++) {
      if (leaves[i].children.length || holds(el, leaves[i]) || hiddenPart(leaves[i])) continue;
      const t = norm(leaves[i].textContent);
      if (t.length < 2 || t.length > 60) continue;
      if (!others.some((o) => o.indexOf(t) >= 0)) return t;
    }
    return "";
  }
  function byRole(role, name) { return every(ROLE_CSS[role] || `[role=${quote(role)}]${tagsFor(role)}`).filter((x) => roleOf(x) === role && nameOf(x) === name); }
  function tagsFor(role) { return Object.keys(TAG_ROLE).filter((t) => TAG_ROLE[t] === role).map((t) => `,${t}`).join(""); }
  function find(l) {
    switch (l?.by) {
      case "testid": return TEST_ATTRS.indexOf(l.attr) < 0 ? [] : every(`[${l.attr}=${quote(l.value)}]`);
      case "role": return byRole(l.role, l.value);
      case "row": return byRole(l.role, l.value).filter((x) => { const r = rowOf(x); return !!r && contentOf(r).indexOf(l.row) >= 0; });
      case "label": return every(FIELD).filter((x) => labelOf(x) === l.value);
      case "placeholder": return every(`[placeholder=${quote(l.value)}]`);
      case "id": return every(`[id=${quote(l.value)}]`);
      case "text": return every(/^[a-z][a-z0-9-]*$/.test(l.tag || "") ? l.tag : "*").filter((x) => x.childElementCount < 6 && contentOf(x) === l.value);
      case "css": return byPath(l.value);
    }
    return [];
  }
  /** Every way to find `el` again that works now, with how many it finds and which of them `el` is. */
  function locatorsOf(el) {
    let tries = [], role = roleOf(el), name = nameOf(el), text = "";
    TEST_ATTRS.forEach((a) => { const v = attr(el, a); if (v && v.length <= 120 && !tries.length) tries.push({ by: "testid", attr: a, value: v }); });
    if (role && name && name.length <= NAME_MAX) {
      tries.push({ by: "role", role: role, value: name });
      const row = rowWords(el);
      if (row) tries.push({ by: "row", role: role, value: name, row: row });
    }
    if (el.matches(FIELD)) {
      const l = labelOf(el), ph = norm(attr(el, "placeholder"));
      if (l && l.length <= NAME_MAX) tries.push({ by: "label", value: l });
      if (ph && ph.length <= NAME_MAX) tries.push({ by: "placeholder", value: ph });
    } else text = contentOf(el);
    if (steadyId(el.id)) tries.push({ by: "id", value: el.id });
    if (text && text.length <= TEXT_MAX) tries.push({ by: "text", tag: tagOf(el), value: text });
    tries.push({ by: "css", value: pathOf(el) });
    return tries.map((t) => {
      const hits = find(t).filter(visible), at = hits.indexOf(el);
      t.of = hits.length; t.n = at;
      return t;
    }).filter((t) => t.n >= 0);
  }
  function targetOf(el) {
    return { role: roleOf(el), tag: tagOf(el), type: typeOf(el), name: (nameOf(el) || (el.matches(FIELD) ? norm(attr(el, "name")) : contentOf(el))).slice(0, NAME_MAX), locators: locatorsOf(el) };
  }

  // ------------------------------------------------------------------ recording
  let rec = null, noted = 0;
  function save() { try { sessionStorage.setItem(BUFFER, JSON.stringify({ id: rec.id, events: rec.events })); } catch { /* memory still has them */ } }
  function forget() { try { sessionStorage.removeItem(BUFFER); } catch { /* nothing was kept there */ } }
  function note(ev) {
    if (!rec || rec.events.length >= EVENTS_MAX) return;
    ev.at = ev.at || Date.now();
    ev.n = `${DOC}.${++noted}`;
    rec.events.push(ev);
    save();
  }
  function heldBy(el) { return String(editable(el) ? contentOf(el) : el.value == null ? "" : el.value).slice(0, VALUE_MAX); }
  /** Write down a field's final value, once, when the person is done with it. */
  function settleField(el) {
    const was = rec.dirty.get(el);
    if (was === undefined) return;
    rec.dirty.delete(el);
    if (rec.typing === el) rec.typing = null;
    const what = secretOf(el);
    if (what) { note({ k: "secret", what: what, t: targetOf(el) }); return; }
    note({ k: "type", v: heldBy(el), t: was });
  }
  function settleAll(but) { if (rec) Array.from(rec.dirty.keys()).forEach((el) => { if (el !== but) settleField(el); }); }
  function real(e) { return e.isTrusted || rec.trustAll; }
  function eventEl(e) { const p = e.composedPath ? e.composedPath()[0] : e.target; return p && p.nodeType === 1 ? p : p?.parentElement ? p.parentElement : null; }
  function loginField(el) { const f = el.form; return !!f && !!f.querySelector("input[type=password]"); }

  function onInput(e) {
    if (!rec || picking) return;
    let el = eventEl(e);
    if (!el) return;
    if (editable(el)) while (el.parentElement && editable(el.parentElement)) el = el.parentElement;
    // A login filled by Vault or the system arrives as a script's event: a sign-in form's fields count either way.
    if (!isText(el) || (!real(e) && !loginField(el))) return;
    settleAll(el);
    // The way to find the field is worked out before its text can change its name.
    if (!rec.dirty.has(el)) rec.dirty.set(el, targetOf(el));
    rec.typing = el;
  }
  function onChange(e) {
    if (!rec || picking) return;
    const el = eventEl(e);
    if (!el) return;
    const ty = typeOf(el);
    if (tagOf(el) === "select") {
      if (!real(e)) return;
      settleAll();
      note({ k: "choose", v: Array.prototype.map.call(el.selectedOptions || [], (o) => norm(o.label || o.textContent)).slice(0, 20), t: targetOf(el) });
    } else if (ty === "checkbox" || ty === "radio") {
      if (!real(e)) return;
      settleAll();
      note({ k: "tick", on: !!el.checked, t: targetOf(el) });
    } else if (ty === "file") {
      settleAll();
      note({ k: "blind", what: "file" });
    } else if (isText(el)) {
      if (!rec.dirty.has(el) && (real(e) || loginField(el))) rec.dirty.set(el, targetOf(el));
      settleField(el);
    }
  }
  function onBlur(e) { if (rec && !picking) { const el = eventEl(e); if (el && rec.dirty.has(el)) settleField(el); } }

  /** The thing a click was meant for: the nearest control around it, or the part under the pointer. */
  function meant(el) {
    const act = up(el, ACTS);
    if (act) {
      if (tagOf(act) === "label" && act.control) return act.control;
      return act;
    }
    for (let p = el, i = 0; p && i < 5; p = parentOf(p), i++) {
      if (typeof p.onclick === "function" || attr(p, "tabindex") !== null) return p;
    }
    let best = null;
    for (let q = el, j = 0; q && j < 6 && getComputedStyle(q).cursor === "pointer"; q = parentOf(q), j++) best = q;
    return best;
  }
  function onClick(e) {
    if (!rec || picking || !real(e) || e.button > 0) return;
    const el = eventEl(e);
    if (!el || el === layerHost) return;
    // Enter in a field presses the form's button by itself: the Enter is the step, not the press it causes.
    if (e.detail === 0 && Date.now() - rec.enterAt < 80) return;
    const on = meant(el), ty = on ? typeOf(on) : "";
    if (on && (isText(on) || tagOf(on) === "select" || tagOf(on) === "option" || ty === "checkbox" || ty === "radio" || ty === "file")) return; // its change is the step
    settleAll();
    const at = Date.now();
    if (on) {
      if (e.detail === 2 && rec.lastClick === on) { note({ k: "click", twice: true, t: rec.lastTarget, at: at }); return; }
      rec.lastClick = on;
      rec.lastTarget = targetOf(on);
      note({ k: "click", t: rec.lastTarget, at: at, away: !!(up(on, "a[target=_blank]")) });
      return;
    }
    // A press on plain content: kept only when the page answers it (a menu that closes, a card with its own listener).
    if (el === document.body || el === document.documentElement) return;
    let t = targetOf(el), mine = rec, changed = false;
    const seen = new MutationObserver((list) => { if (list.some((m) => m.target !== layerHost)) changed = true; });
    seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    setTimeout(() => { seen.disconnect(); if (changed && rec === mine) note({ k: "click", t: t, at: at, plain: true }); }, 300);
  }
  function onKey(e) {
    if (!rec || picking || !real(e) || e.isComposing || e.repeat) return;
    const el = eventEl(e);
    if (!el?.matches?.(FIELD)) return;
    const key = e.key, combo = roleOf(el) === "combobox" || attr(el, "aria-autocomplete") || attr(el, "aria-expanded") !== null;
    if (key === "Enter") {
      if (tagOf(el) === "select") return;
      const lines = tagOf(el) === "textarea" || editable(el);
      if (lines) {
        // Enter in a longer text is a new line, unless the page uses it to send.
        const held = rec.dirty.get(el), text = secretOf(el) ? null : heldBy(el), mine = rec, at = Date.now();
        setTimeout(() => {
          if (!e.defaultPrevented || rec !== mine) return;
          if (held && text !== null) { mine.dirty.delete(el); note({ k: "type", v: text, t: held, at: at }); }
          note({ k: "press", key: "Enter", t: held || targetOf(el), at: at + 1 });
        }, 0);
        return;
      }
      settleField(el);
      rec.enterAt = Date.now();
      note({ k: "press", key: "Enter", t: targetOf(el) });
    } else if (key === "Escape") { settleField(el); note({ k: "press", key: "Escape", t: targetOf(el) }); }
    else if ((key === "ArrowDown" || key === "ArrowUp") && combo && tagOf(el) !== "select") { settleField(el); note({ k: "press", key: key, t: targetOf(el) }); }
  }
  /**
   * The page is left. What it noted stays for the next page of this site; its listeners go, because a page the browser keeps for
   * Back would otherwise go on noting after the recording has ended. The app starts it again when it finds it not recording.
   */
  function onLeave() { if (rec) { settleAll(); unlisten(); rec = null; } endPick(); picking = null; watchRun(false); }
  /** Back or Forward inside one document. A `#place` link fires this too; the app tells the two apart by the press before it. */
  function onWent() { if (rec && !picking) { settleAll(); note({ k: "went", to: location.href }); } }
  /** How this document came to be: "navigate", "reload" or "back_forward". */
  function navType() { try { return performance.getEntriesByType("navigation")[0].type || ""; } catch { return ""; } }
  function onWindowBlur() {
    if (!rec || picking) return;
    setTimeout(() => {
      const a = document.activeElement;
      if (!rec || !a || !/^i?frame$/.test(tagOf(a)) || rec.lastFrame === a) return;
      rec.lastFrame = a;
      let host = "";
      try { host = new URL(a.src, location.href).host; } catch { host = ""; }
      note({ k: "blind", what: "frame", host: host });
    }, 0);
  }
  const LISTEN = [["input", onInput], ["change", onChange], ["focusout", onBlur], ["click", onClick], ["keydown", onKey]];
  /** The page's own questions (alert, confirm, prompt) and what the person answered, so a replay can answer them the same. */
  let asked = null;
  function hookAsk() {
    if (asked) return;
    asked = { alert: window.alert, confirm: window.confirm, prompt: window.prompt, ours: {} };
    ["alert", "confirm", "prompt"].forEach((k) => {
      const own = asked[k];
      if (typeof own !== "function") return;
      window[k] = asked.ours[k] = (...given) => {
        const m = given[0];
        settleAllSafe();
        const out = own.apply(window, given);
        if (rec) note({ k: "answer", ask: k, says: norm(m).slice(0, 200), yes: k === "alert" ? true : k === "confirm" ? out === true : out !== null, v: k === "prompt" && typeof out === "string" ? out.slice(0, VALUE_MAX) : undefined });
        return out;
      };
    });
  }
  function settleAllSafe() { if (rec) settleAll(); }
  /** Give them back, unless the page has put its own there since. */
  function unhookAsk() { if (asked) { ["alert", "confirm", "prompt"].forEach((k) => { if (window[k] === asked.ours[k]) window[k] = asked[k]; }); asked = null; } }
  function record(a) {
    if (rec && rec.id === a.id) return true;
    unlisten();
    rec = { id: a.id, trustAll: a.trustAll === true, events: [], dirty: new Map(), typing: null, enterAt: 0, lastClick: null, lastTarget: null, lastFrame: null };
    // What the page before this one noted as it was left. Leftovers of another recording are thrown away.
    try {
      const kept = JSON.parse(sessionStorage.getItem(BUFFER) || "null");
      if (kept && kept.id === a.id && Array.isArray(kept.events)) rec.events = kept.events.slice(0, EVENTS_MAX);
      else forget();
    } catch { forget(); }
    every("input[type=password]").forEach((x) => { wasPassword.add(x); });
    LISTEN.forEach((l) => { window.addEventListener(l[0], l[1], true); });
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("popstate", onWent);
    hookAsk();
    return true;
  }
  function unlisten() {
    unhookAsk();
    LISTEN.forEach((l) => { window.removeEventListener(l[0], l[1], true); });
    window.removeEventListener("blur", onWindowBlur);
    window.removeEventListener("popstate", onWent);
  }
  /** Ends it here, and takes away what waits in the site's storage even when this document never recorded. */
  function stopRecording() { unlisten(); rec = null; forget(); }
  function drain(a) {
    const out = { events: [], recording: rec ? rec.id : null, typing: null, gone: [], from: !!document.referrer, nav: navType(), w: innerWidth };
    if (!rec) return out;
    if (a.last) settleAll();
    if (rec.typing?.isConnected && rec.dirty.has(rec.typing)) out.typing = rec.dirty.get(rec.typing).name;
    // An answer can be lost on its way when the page moves on, so a note stays until the app says it has it.
    const had = Array.isArray(a.had) ? a.had : [];
    if (had.length && rec.events.some((e) => had.indexOf(e.n) >= 0)) { rec.events = rec.events.filter((e) => had.indexOf(e.n) < 0); if (rec.events.length) save(); else forget(); }
    out.events = rec.events.slice();
    // "Is gone" is noted when the part goes: which of these are no longer on the page.
    (Array.isArray(a.watch) ? a.watch : []).slice(0, 10).forEach((w) => { if (!seenBy(w.locators)) out.gone.push(w.id); });
    if (a.last) stopRecording();
    return out;
  }
  function seenBy(locs) { return (locs || []).some((l) => l.by !== "css" && find(l).some(visible)) || ((locs || []).length === 1 && find(locs[0]).some(visible)); }

  // ------------------------------------------------------------------ pointing at a part ("Check something here")
  let picking = null;
  function startPick(a) {
    endPick();
    layer().tip(a.tip || "");
    picking = { done: false, cur: null };
    PICK_ON.forEach((t) => { window.addEventListener(t, onPick, true); });
    return true;
  }
  const PICK_ON = ["mousemove", "pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "keydown"];
  function endPick() {
    PICK_ON.forEach((t) => { window.removeEventListener(t, onPick, true); });
    if (picking) { picking.done = true; clearLayer(); }
  }
  function pickable(el) { return el && el.nodeType === 1 && el !== layerHost && el !== document.documentElement && el !== document.body ? el : null; }
  function onPick(e) {
    if (!picking || picking.done) return;
    if (e.type === "mousemove") { picking.cur = pickable(atPoint(e.clientX, e.clientY)); if (picking.cur) layer().box(boxOf(picking.cur), "", false); return; }
    if (e.type === "keydown") {
      if (e.key === "Escape") { stopEvent(e); endPick(); }
      else if (e.key === "ArrowUp" && picking.cur) { stopEvent(e); picking.cur = pickable(parentOf(picking.cur)) || picking.cur; layer().box(boxOf(picking.cur), "", false); }
      else if (e.key === "Enter" && picking.cur) { stopEvent(e); picked(picking.cur); }
      return;
    }
    stopEvent(e);
    if (e.type !== "click") return;
    const el = picking.cur || pickable(atPoint(e.clientX, e.clientY));
    if (el) picked(el);
  }
  function stopEvent(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  /** What could be checked about this part, as it is now. */
  function picked(el) {
    const field = up(el, FIELD);
    if (field) el = field;
    const out = { t: targetOf(el), text: field ? "" : contentOf(el).slice(0, SHOWN_MAX) };
    if (field) {
      const what = secretOf(field), ty = typeOf(field);
      if (what) out.secret = what;
      else if (ty === "checkbox" || ty === "radio") out.ticked = !!field.checked;
      else out.value = tagOf(field) === "select" ? Array.prototype.map.call(field.selectedOptions, (o) => norm(o.label || o.textContent)).join(", ") : heldBy(field);
    }
    const row = alike(el);
    if (row) out.rows = { t: targetOf(row.parentElement), tag: tagOf(row), n: rowsIn(row.parentElement, tagOf(row)) };
    endPick();
    picking = { done: true, out: out };
  }
  function rowsIn(box, tag) { return Array.prototype.filter.call(box.children, (c) => tagOf(c) === tag && drawn(c)).length; }
  /** The nearest thing around `el` that repeats: a table row, a list item, a card among cards. */
  function alike(el) {
    let loose = null;
    for (let p = el, i = 0; p?.parentElement && i < 10 && p !== document.body; p = p.parentElement, i++) {
      const t = tagOf(p), n = rowsIn(p.parentElement, t);
      if (n >= 1 && p.matches(ROWS)) return p;
      if (n >= 2 && !loose && !/^(td|th|span|a|p|br|label|input|option|h[1-6])$/.test(t) && attr(p, "class")) {
        const c = attr(p, "class"), same = Array.prototype.filter.call(p.parentElement.children, (x) => tagOf(x) === t && attr(x, "class") === c).length;
        if (same >= 2) loose = p;
      }
    }
    return loose;
  }

  // ------------------------------------------------------------------ replay: looking, acting, saying what is there
  let keys = new WeakMap(), nextKey = 1, held = new Map();
  function keyOf(el) {
    let k = keys.get(el);
    if (!k) { k = nextKey++; keys.set(el, k); }
    held.set(k, el);
    if (held.size > 400) held.delete(held.keys().next().value);
    return k;
  }
  function factsOf(el) {
    const off = el.disabled === true || low(attr(el, "aria-disabled")) === "true" || !!up(el, "fieldset:disabled");
    return { key: keyOf(el), name: nameOf(el).slice(0, NAME_MAX) || contentOf(el).slice(0, NAME_MAX), role: roleOf(el), tag: tagOf(el), box: boxOf(el), off: off, readonly: el.readOnly === true };
  }
  let lastChange = Date.now(), watcher = null, person = 0, ours = 0;
  function onPerson(e) { if (e.isTrusted && Date.now() > ours) person = Date.now(); }
  function watchRun(on) {
    if (on && !watcher) {
      watcher = new MutationObserver((list) => { if (list.some((m) => m.target !== layerHost && !(m.target === document.documentElement && m.type === "childList"))) lastChange = Date.now(); });
      watcher.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      window.addEventListener("pointerdown", onPerson, true);
      window.addEventListener("keydown", onPerson, true);
      person = 0;
    } else if (!on && watcher) {
      watcher.disconnect(); watcher = null;
      window.removeEventListener("pointerdown", onPerson, true);
      window.removeEventListener("keydown", onPerson, true);
      clearLayer(); held.clear();
    }
  }
  function state() { const p = person > 0; person = 0; return { ready: document.readyState !== "loading", quiet: Date.now() - lastChange, person: p }; }
  /** What each locator finds now. The one element it means is described when there is no doubt which it is. */
  function look(a) {
    watchRun(true);
    const out = state();
    out.hits = (a.locators || []).slice(0, 12).map((l) => {
      const all = find(l), vis = all.filter(visible);
      const at = l.of > 1 ? (vis.length === l.of ? vis[l.n] : null) : vis.length === 1 ? vis[0] : null;
      return { all: all.length, seen: vis.length, at: at ? factsOf(at) : null };
    });
    return out;
  }
  function use(a) { const el = held.get(a.key); return el?.isConnected ? el : null; }
  function nativeSet(el, v) {
    const proto = tagOf(el) === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, "value");
    if (d?.set) d.set.call(el, v); else el.value = v;
  }
  function fire(el, type) { el.dispatchEvent(new Event(type, { bubbles: true, composed: true })); }
  function fill(el, v) {
    el.focus();
    if (editable(el)) {
      const r = document.createRange(); r.selectNodeContents(el);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      if (!(document.execCommand?.("insertText", false, v))) { el.textContent = v; fire(el, "input"); }
      return;
    }
    nativeSet(el, v); fire(el, "input"); fire(el, "change");
  }
  function choose(el, want) {
    const opts = Array.prototype.slice.call(el.options || []), hit = [];
    want.forEach((w) => { const o = opts.filter((x) => norm(x.label || x.textContent) === w)[0] || opts.filter((x) => x.value === w)[0]; if (o) hit.push(o); });
    if (hit.length !== want.length) return { missing: want.filter((w) => !opts.some((x) => norm(x.label || x.textContent) === w || x.value === w))[0], have: opts.map((o) => norm(o.label || o.textContent)).filter(Boolean).slice(0, 8) };
    opts.forEach((o) => { const on = hit.indexOf(o) >= 0; if (o.selected !== on) o.selected = on; });
    fire(el, "input"); fire(el, "change");
    return { ok: true };
  }
  const DO = {
    /** Bring it into view and say where to press it, or what covers it. */
    aim: (el) => { bringIn(el); const p = pressPoint(el); p.box = boxOf(el); return p; },
    focus: (el) => { bringIn(el); el.focus(); if (el.select && isText(el)) try { el.select(); } catch { /* a number field has no selection */ } else if (editable(el)) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } return { on: focused() === el }; },
    private: (el) => { alsoPrivate.add(el); return { ok: true }; },
    /** Whether something is in it, and nothing about what. */
    filled: (el) => ({ on: (editable(el) ? contentOf(el) : String(el.value || "")).length > 0 }),
    value: (el) => secretOf(el) ? { secret: true, filled: String(el.value || "").length > 0 } : { v: heldBy(el) },
    ticked: (el) => ({ on: el.checked === true || low(attr(el, "aria-checked")) === "true" }),
    fill: (el, a) => { fill(el, String(a.v)); return { ok: true }; },
    choose: (el, a) => choose(el, a.v || []),
    click: (el) => { face(el).click(); return { ok: true }; },
    text: (el) => ({ v: contentOf(el).slice(0, SHOWN_MAX) }),
    /** Every way to find it as the page is now: what a check takes over when the person says to update it. */
    describe: (el) => ({ t: targetOf(el) }),
    rows: (el, a) => ({ n: rowsIn(el, a.tag) }),
  };
  function focused() { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; }
  function pageHas(text) { return roots().some((r) => contentOf(r === document ? document.body || document.documentElement : r).indexOf(text) >= 0); }
  function near(a) {
    const css = ROLE_CSS[a.role] || "button,a[href],h1,h2,h3,[role=button],[role=link]", seen = {};
    return every(css).filter(visible).map((x) => ({ role: roleOf(x), name: nameOf(x).slice(0, NAME_MAX) }))
      .filter((x) => { const k = `${x.role}\n${x.name}`; if (!x.name || seen[k]) return false; seen[k] = 1; return true; }).slice(0, 200);
  }
  function heading() { const h = every("h1,[role=heading][aria-level='1'],h2").filter(visible)[0]; return h ? { t: targetOf(h), text: contentOf(h).slice(0, SHOWN_MAX) } : null; }
  /**
   * Boxes to black out in a picture of the page: every field with something in it that must not be read, and every part that comes
   * from another page, because a card field can sit in there and this script can't look.
   */
  function masks() {
    const fields = every("input,textarea,[contenteditable=''],[contenteditable=true]").filter((x) => DO.filled(x).on && visible(x) && secretOf(x));
    return { w: innerWidth, h: innerHeight, boxes: fields.concat(every("iframe,frame,object,embed").filter(visible)).map(boxOf) };
  }

  // ------------------------------------------------------------------ the layer drawn on the page (it takes no presses)
  let layerHost = null, layerParts = null;
  const LABEL = 'position:fixed;padding:4px 8px;border-radius:6px;background:#1c2330;color:#fff;font:500 12px/1.35 -apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
  const BOX = "border:2px solid #2f6fe4;background:rgba(47,111,228,.12);box-shadow:0 0 0 3px rgba(47,111,228,.18)";
  const BAD_BOX = "border:2px dashed #c2362b;background:rgba(194,54,43,.1);box-shadow:0 0 0 3px rgba(194,54,43,.18)";
  function part(css) { const d = document.createElement("div"); d.style.cssText = css; return d; }
  function layer() {
    if (!layerHost?.isConnected) {
      layerHost = document.createElement("div");
      layerHost.setAttribute("aria-hidden", "true");
      layerHost.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
      // Built and styled by hand: a page's own content policy may refuse a <style> and markup set as text.
      const s = layerHost.attachShadow({ mode: "closed" });
      layerParts = { b: part("display:none"), l: part("display:none"), t: part(`display:none;${LABEL};left:50%;top:12px;transform:translateX(-50%);max-width:90vw;padding:6px 12px;border-radius:999px`) };
      s.append(layerParts.b, layerParts.l, layerParts.t);
      document.documentElement.appendChild(layerHost);
    }
    const p = layerParts;
    return {
      box: (b, label, bad) => {
        p.b.style.cssText = `position:fixed;box-sizing:border-box;border-radius:6px;${bad ? BAD_BOX : BOX};left:${b.x - 3}px;top:${b.y - 3}px;width:${b.w + 6}px;height:${b.h + 6}px`;
        p.l.textContent = label || "";
        p.l.style.cssText = label ? `${LABEL};max-width:320px;left:${Math.max(6, Math.min(b.x - 3, innerWidth - 200))}px;top:${b.y > 34 ? b.y - 32 : b.y + b.h + 8}px` : "display:none";
      },
      tip: (t) => { p.t.textContent = t; p.t.style.display = t ? "block" : "none"; },
    };
  }
  function clearLayer() { if (layerHost) layerHost.remove(); layerHost = null; layerParts = null; }

  // ------------------------------------------------------------------ the one way in
  const OPS = {
    hello: () => ({ ready: document.readyState !== "loading", w: innerWidth, h: innerHeight }),
    record: record, drain: drain,
    /** `id`: only that recording, so a start that was given up can't end the one after it. */
    stop: (a) => { if (a.id && rec && rec.id !== a.id) return false; stopRecording(); endPick(); picking = null; clearLayer(); leave(); return true; },
    pick: startPick,
    picked: () => { const p = picking; if (!p) return { state: "off" }; if (!p.done) return { state: "picking" }; picking = null; return p.out ? { state: "picked", out: p.out } : { state: "off" }; },
    unpick: () => { endPick(); picking = null; return true; },
    look: look,
    on: (a) => { const el = use(a); return el && hasKey(DO, a.do) ? DO[a.do](el, a) : { lost: true }; },
    has: (a) => ({ found: pageHas(norm(a.text)) }),
    near: near, heading: heading, masks: masks,
    mark: (a) => { const el = a.key ? use(a) : null; if (el) layer().box(boxOf(el), a.label, a.bad === true); else clearLayer(); return true; },
    /** The next moment is the run's own, or was the person's by agreement: nothing in it counts as taking over. */
    ours: (a) => { person = 0; ours = Date.now() + Math.min(5000, Number(a.ms) || 0); return true; },
    done: () => { watchRun(false); clearLayer(); leave(); return true; },
  };
  /** Nothing of this script stays on the page once neither a recording nor a run needs it. */
  function leave() {
    if (rec || watcher || picking) return;
    clearInterval(idle);
    window.removeEventListener("pagehide", onLeave, true);
    delete window[KEY];
  }
  // The app that asked may be gone (its window was closed): after some minutes without a word from it, everything here ends.
  const IDLE_MS = 5 * 60_000;
  let heard = Date.now();
  const idle = setInterval(() => { if (Date.now() - heard > IDLE_MS) { stopRecording(); endPick(); picking = null; watchRun(false); clearLayer(); leave(); } }, 30_000);
  window.addEventListener("pagehide", onLeave, true);
  function run(op, args) {
    rootsNow = null;
    heard = Date.now();
    try { return { doc: DOC, url: location.href, out: hasKey(OPS, op) ? OPS[op](args || {}) : null }; }
    catch (e) { return { doc: DOC, url: location.href, error: String((e?.message) || e).slice(0, 200) }; }
    finally { rootsNow = null; }
  }
  Object.defineProperty(window, KEY, { value: { v: VERSION, run: run }, configurable: true, enumerable: false });
  return true;
})()
