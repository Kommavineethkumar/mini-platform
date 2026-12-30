// What looks at an app from the inside (Test and fix, docs/design/builder-test.md). `bootTest` is serialised into a copy of the
// app by `buildAppDoc` with `test`. It works in two ways:
//   `run`     in a copy out of sight: opens each screen, and the forms its Add buttons open, measures what is on it in light and
//             in dark, and posts one report. With `press` it measures nothing: it presses what there is on each screen, so an
//             error behind a button is met. Nothing that deletes or clears is pressed.
//   without   in a copy on the test view: opens a screen and rings a part when Builder asks. Nothing else.
// In both, the page's dialogs are answered at once and printing does nothing: a copy never holds up Builder.
// The report comes from the app's own page, so nothing in it is trusted: `readReport` (testRun.ts) checks and trims it.

export type SeenKind = "side" | "cut" | "tap" | "faint" | "name" | "blank" | "overlap";

export interface TestFrameConfig {
  channel: string;
  max: number;
  nameMax: number;
  /** Absent: a copy a person looks at. */
  run?: {
    /** Press the buttons of every screen instead of measuring. The smoke run (app/smoke.ts) presses what the first screens show. */
    press?: boolean;
    /** Measure how easy things are to tap. */
    touch: boolean;
    /** The copy started with nothing in it: a screen that says nothing then is told apart from one that is broken. */
    empty: boolean;
    /** Open the forms that adding something opens. Not while the person may be typing elsewhere: a form takes the keyboard. */
    forms: boolean;
    themes: readonly ("light" | "dark")[];
    minTap: number;
    settle: number;
    wait: number;
    maxSeen: number;
  };
  /** Glide to a part, or jump. */
  smooth?: boolean;
}

/** Colours an app can use that follow light and dark, in the order they are tried for words that are too faint. */
export const TEXT_VARS = ["--muted", "--text", "--on-accent"] as const;

/** Runs in the frame. It must not close over anything outside itself. */
export function bootTest(win: Window & typeof globalThis, cfg: TestFrameConfig, tabsOf: (doc: Document, max: number) => HTMLElement[], textVars: readonly string[]) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  win.confirm = () => true;
  win.alert = () => undefined;
  win.prompt = () => null;
  win.print = () => undefined;
  const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const wait = (ms: number) => new Promise<void>((done) => { win.setTimeout(done, ms); });
  const nameOf = (t: Element) => tidy(t.textContent).slice(0, cfg.nameMax);
  const said = (el: Element) => tidy(el.getAttribute("aria-label") || el.textContent || (el as HTMLInputElement).value).slice(0, 60);
  const shown = (el: Element) => {
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = win.getComputedStyle(n);
      if ((n as HTMLElement).hidden || cs.display === "none" || Number.parseFloat(cs.opacity) === 0) return false;
    }
    return win.getComputedStyle(el).visibility !== "hidden";
  };
  const goTo = (name: string) => {
    const tab = tabsOf(doc, cfg.max).find((t) => nameOf(t) === name);
    if (!tab || tab.getAttribute("aria-selected") === "true") return false;
    try { tab.click(); } catch { /* the app's own error, heard elsewhere */ }
    return true;
  };
  const OPENS = /^\W*(?:add|new|create|log|record)\b/i;
  const openers = () => Array.from(doc.querySelectorAll<HTMLElement>("button, [role=button]"))
    .filter((b) => shown(b) && !(b as HTMLButtonElement).disabled && !b.closest("dialog, [role=dialog], form") && (b.getAttribute("aria-haspopup") === "dialog" || OPENS.test(said(b))));
  const dialogs = () => Array.from(doc.querySelectorAll<HTMLElement>("dialog[open], [role=dialog]")).filter(shown);
  const shut = () => {
    for (const d of dialogs()) {
      if (typeof (d as HTMLDialogElement).close === "function") { try { (d as HTMLDialogElement).close(); } catch { /* already closed */ } continue; }
      const out = Array.from(d.querySelectorAll<HTMLElement>("button")).find((b) => /^(?:cancel|close|done|×|✕)/i.test(said(b)));
      if (out) out.click();
    }
  };

  // --- A copy a person looks at: open a screen, ring a part. ---
  const lookAt = () => {
    let ring: HTMLElement | null = null;
    let at: Element | null = null;
    let seq = 0;
    let opened = false;
    const place = () => {
      if (!ring || !at) return;
      if (!at.isConnected) { ring.style.opacity = "0"; return; }
      const r = at.getBoundingClientRect();
      const vw = doc.documentElement.clientWidth;
      const left = Math.max(2, r.left - 4), right = Math.min(vw - 2, r.right + 4);
      Object.assign(ring.style, { left: `${left}px`, top: `${r.top - 4}px`, width: `${Math.max(8, right - left)}px`, height: `${r.height + 8}px`, opacity: right > left ? "1" : "0" });
      win.requestAnimationFrame(place);
    };
    const clear = () => { at = null; ring?.remove(); ring = null; if (opened) { opened = false; shut(); } };
    const mark = async (m: Record<string, unknown>) => {
      const mine = ++seq;
      clear();
      const str = (v: unknown) => (typeof v === "string" ? v : "");
      if (str(m.screen) && goTo(str(m.screen))) await wait(160);
      if (str(m.opener)) {
        const b = openers().find((x) => said(x) === str(m.opener));
        if (b) { opened = true; b.click(); await wait(200); }
      }
      if (mine !== seq) return;
      const find = (q: string) => { try { return q ? Array.from(doc.querySelectorAll(q)).filter(shown) : []; } catch { return []; } };
      const words = str(m.words);
      const same = (el: Element) => !words || said(el).startsWith(words.slice(0, 30));
      const byPath = find(str(m.path));
      const bySel = find(str(m.sel));
      const el = byPath.find(same) ?? bySel.find(same) ?? byPath[0] ?? bySel[0];
      if (!el) { post({ type: "marked", ok: false }); return; }
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: cfg.smooth ? "smooth" : "auto" });
      ring = doc.createElement("div");
      ring.setAttribute("aria-hidden", "true");
      ring.style.cssText = "position:fixed;margin:0;padding:0;inset:auto;box-sizing:border-box;border:2.5px solid #f59e0b;border-radius:10px;background:rgba(245,158,11,.10);box-shadow:0 0 0 4px rgba(245,158,11,.28),0 0 0 200vmax rgba(10,12,20,.18);pointer-events:none;z-index:2147483647;overflow:visible"; // style-ok: drawn inside the sandboxed app, which has no kit tokens
      doc.documentElement.append(ring);
      // Above an open form as well: a form stands in the browser's top layer.
      try { ring.popover = "manual"; ring.showPopover(); } catch { ring.removeAttribute("popover"); }
      at = el;
      place();
      post({ type: "marked", ok: true });
    };
    win.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as Record<string, unknown> | null;
      if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel) return;
      if (d.type === "mark") { if (typeof d.path === "string") void mark(d); else { seq += 1; clear(); } }
    });
  };
  const run = cfg.run;
  if (!run) { lookAt(); return; }

  // --- A copy out of sight: measure. ---
  win.HTMLElement.prototype.focus = () => undefined; // it must never take the keyboard from the person
  const still = doc.createElement("style");
  // Nothing moves while it is measured: a colour on its way to another one reads as neither.
  // style-ok: stops the motion of a copy that is only measured
  still.textContent = "*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-duration:1ms!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}";
  doc.documentElement.append(still);
  // Out of sight some browsers draw no frames: what opened with a fade would stay at the faint start of it, however short.
  const rest = () => { for (const a of doc.getAnimations?.() ?? []) try { a.finish(); } catch { /* one without an end */ } };

  type Rgba = [number, number, number, number];
  const known = new Map<string, Rgba | null>();
  let pen: CanvasRenderingContext2D | null | undefined;
  const colour = (v: string): Rgba | null => {
    const had = known.get(v);
    if (had !== undefined) return had;
    let out: Rgba | null = null;
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v.trim());
    if (m) out = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4])];
    else if (v) {
      // Any other way to write a colour (oklch, color-mix): what the browser itself paints for it.
      if (pen === undefined) { const c = doc.createElement("canvas"); c.width = c.height = 1; pen = c.getContext("2d", { willReadFrequently: true }); }
      if (pen) {
        pen.clearRect(0, 0, 1, 1);
        pen.fillStyle = "#000"; // style-ok: read back by the canvas, never drawn
        pen.fillStyle = v;
        pen.fillRect(0, 0, 1, 1);
        const d = pen.getImageData(0, 0, 1, 1).data;
        out = [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, (d[3] ?? 0) / 255];
      }
    }
    known.set(v, out);
    return out;
  };
  const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => (top[i as 0] * top[3] + under[i as 0] * (1 - top[3]))).concat(1) as Rgba;
  const lum = (c: Rgba) => {
    const ch = (x: number) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
  };
  const ratioOf = (a: Rgba, b: Rgba) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** What is painted behind, from the nearest up. Null when a picture is there, which has no one colour. */
  const behind = (chain: Element[]): Rgba | null => {
    const layers: Rgba[] = [];
    for (const n of chain) {
      const cs = win.getComputedStyle(n);
      if ((cs.backgroundImage && cs.backgroundImage !== "none") || /^(?:img|canvas|video|svg|picture)$/i.test(n.tagName)) return null;
      const c = colour(cs.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] > 0.98) break; }
    }
    const dark = win.getComputedStyle(doc.documentElement).colorScheme.includes("dark") && doc.documentElement.classList.contains("dark");
    let base: Rgba = dark ? [18, 18, 18, 1] : [255, 255, 255, 1];
    for (const c of layers.reverse()) base = over(c, base);
    return base;
  };
  const up = (el: Element) => { const out: Element[] = []; for (let n: Element | null = el; n; n = n.parentElement) out.push(n); return out; };

  const IDENT = /^[A-Za-z_][\w-]*$/;
  const STATE = /^(?:is-|has-|js-)|^(?:active|selected|open|on|off|done|current|hidden|visible|dragging)$/;
  const ownSel = (el: Element): string => {
    const classes = Array.from(el.classList).filter((c) => IDENT.test(c) && !STATE.test(c)).slice(0, 3);
    return classes.length ? `${el.tagName.toLowerCase()}.${classes.join(".")}` : IDENT.test(el.id) ? `#${el.id}` : "";
  };
  /** A rule's words for this part and the ones drawn like it: its own classes, else its place in the nearest part with some. */
  const selOf = (el: Element): string => {
    const own = ownSel(el);
    if (own) return own;
    for (let n = el.parentElement, i = 0; n && n !== doc.body && i < 4; n = n.parentElement, i++) { const s = ownSel(n); if (s) return `${s} ${el.tagName.toLowerCase()}`; }
    return "";
  };
  const pathOf = (el: Element): string => {
    const steps: string[] = [];
    for (let n: Element | null = el; n && n !== doc.body && steps.length < 14; n = n.parentElement) {
      const all = n.parentElement?.children;
      steps.unshift(`${n.tagName.toLowerCase().replace(/[^a-z0-9-]/g, "")}:nth-child(${all ? Array.prototype.indexOf.call(all, n) + 1 : 1})`);
    }
    return `body > ${steps.join(" > ")}`;
  };
  const KIND: Record<string, string> = {
    table: "table", img: "picture", svg: "picture", canvas: "drawing", pre: "code block", nav: "menu", header: "header", footer: "footer",
    form: "form", ul: "list", ol: "list", input: "field", textarea: "field", select: "choice", button: "button", a: "link",
    h1: "heading", h2: "heading", h3: "heading", p: "text", label: "label", video: "video", dialog: "form", summary: "button",
  };
  const kindOf = (el: Element) => (el.getAttribute("role") === "button" || el.getAttribute("role") === "tab" ? "button" : KIND[el.tagName.toLowerCase()] ?? "part");

  const seen: Record<string, unknown>[] = [];
  let parts = 0;
  const add = (kind: string, el: Element, at: { screen: string; theme: string; opener?: string }, more: Record<string, unknown> = {}, sel = selOf(el)) => {
    if (seen.length >= run.maxSeen) return;
    let reach = 0;
    if (sel) { try { reach = Array.from(doc.querySelectorAll(sel)).filter(shown).length; } catch { reach = 0; } }
    seen.push({ kind, ...at, what: kindOf(el), words: said(el), sel, reach, path: pathOf(el), tag: (el.cloneNode(false) as Element).outerHTML.replace(/<\/[^>]*>$/, "").slice(0, 300), ...more });
  };
  /** Boxes that hold words of their own. */
  const texts = (root: Element) => {
    const out: { el: HTMLElement; text: string; box: DOMRect }[] = [];
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
      if (out.length >= 500) break;
      if (!(el instanceof win.HTMLElement) || el.closest("script, style, template, noscript, svg, dialog:not([open]), [data-mini-jobs]")) continue;
      if (/^(?:INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
        const f = el as unknown as HTMLInputElement;
        if (/^(?:checkbox|radio|range|color|hidden|file)$/.test(f.type) || !tidy(f.value) || !shown(el)) continue;
        out.push({ el, text: tidy(el.tagName === "SELECT" ? (el as unknown as HTMLSelectElement).selectedOptions[0]?.text : f.value), box: el.getBoundingClientRect() });
        continue;
      }
      const nodes = Array.from(el.childNodes).filter((n) => n.nodeType === 3 && tidy(n.textContent));
      if (!nodes.length || !shown(el)) continue;
      const range = doc.createRange();
      range.setStartBefore(nodes[0] as Node);
      range.setEndAfter(nodes[nodes.length - 1] as Node);
      const box = range.getBoundingClientRect();
      const own = el.getBoundingClientRect();
      // Words for screen readers alone are kept in a box of a pixel.
      if (box.width < 3 || box.height < 3 || own.width <= 2 || own.height <= 2) continue;
      out.push({ el, text: tidy(nodes.map((n) => n.textContent).join(" ")), box });
    }
    return out;
  };
  const cuts = (v: string) => v === "hidden" || v === "clip";

  const measureShape = (root: Element, at: { screen: string; theme: string; opener?: string }) => {
    const vw = doc.documentElement.clientWidth || win.innerWidth;
    const all = Array.from(root.querySelectorAll<HTMLElement>("*"));
    parts += all.length;
    // Runs off the side. A box that scrolls or clips and itself fits has taken care of what is in it, and a drawer that is
    // wholly past the edge is waiting to be opened. The outermost part is the one to name.
    const off: Element[] = [];
    const sides: { el: Element; wide: Element }[] = [];
    for (const el of all) {
      if (off.length >= 6) break;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= vw + 2 || r.left >= vw - 1 || off.some((o) => o.contains(el))) continue;
      let meant = !shown(el);
      for (let n = el.parentElement; !meant && n && n !== doc.body && n !== doc.documentElement; n = n.parentElement) {
        if (win.getComputedStyle(n).overflowX !== "visible" && n.getBoundingClientRect().right <= vw + 2) meant = true;
      }
      if (meant) continue;
      // Something there for looks alone may bleed over the edge.
      if (!tidy(el.textContent) && !el.matches("img, canvas, table, input, button, select, textarea, video") && !el.querySelector("img, canvas, table, input, button, svg")) continue;
      const wide = el.matches("table") ? el : Array.from(el.querySelectorAll("table")).find((t) => t.getBoundingClientRect().width > vw - 8) ?? el;
      off.push(el);
      sides.push({ el, wide });
    }
    // Parts of a grid grow with their widest neighbour. The one to name is the one without which the others fit.
    const past = (el: Element) => el.getBoundingClientRect().right > vw + 2;
    const causes = sides.filter(({ el }) => {
      const beside = sides.filter((o) => o.el !== el && o.el.parentElement === el.parentElement);
      if (!beside.length) return true;
      const was = (el as HTMLElement).style.display;
      (el as HTMLElement).style.display = "none";
      const cured = beside.every((o) => !past(o.el));
      (el as HTMLElement).style.display = was;
      return cured;
    });
    for (const { wide } of causes.length ? causes : sides) {
      const cs = win.getComputedStyle(wide);
      add("side", wide, at, { px: Math.round(wide.getBoundingClientRect().right - vw), grid: cs.display.includes("grid") || cs.display.includes("flex") });
    }
    const boxes = texts(root);
    // Words cut off: by their own box or one just round them, with no "…" and no way to scroll.
    for (const { el, box, text } of boxes) {
      for (let n: HTMLElement | null = el, i = 0; n && n !== doc.body && i < 3; n = n.parentElement, i++) {
        const cs = win.getComputedStyle(n);
        if (/auto|scroll/.test(cs.overflowX + cs.overflowY)) break;
        if (!cuts(cs.overflowX) && !cuts(cs.overflowY)) continue;
        const clamp = cs.getPropertyValue("-webkit-line-clamp").trim();
        const r = n.getBoundingClientRect();
        if (cs.textOverflow === "ellipsis" || (clamp && clamp !== "none") || r.width < 12 || r.height < 8) break;
        const x = Math.max(box.right - r.right, r.left - box.left), y = Math.max(box.bottom - r.bottom, r.top - box.top);
        if ((cuts(cs.overflowX) && x > 4 && x < box.width) || (cuts(cs.overflowY) && y > 5 && y < box.height)) add("cut", n, at, { words: text.slice(0, 60) });
        break;
      }
    }
    // Words on words. Bars that stay in place while the page moves under them are meant to cover it.
    const stuck = (el: Element) => up(el).some((n) => /fixed|sticky/.test(win.getComputedStyle(n).position));
    const free = boxes.filter((b) => !/^(?:INPUT|SELECT|TEXTAREA)$/.test(b.el.tagName) && !stuck(b.el));
    let crossed = 0;
    for (let i = 0; i < free.length && crossed < 4; i++) {
      for (let j = i + 1; j < free.length; j++) {
        const a = free[i], b = free[j];
        if (!a || !b || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left), h = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (w <= 4 || h <= 4 || w * h < 0.4 * Math.min(a.box.width * a.box.height, b.box.width * b.box.height)) continue;
        crossed += 1;
        add("overlap", b.el, at, { words: b.text.slice(0, 60), other: a.text.slice(0, 60) });
        break;
      }
    }
    const controls = Array.from(root.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [role=button], [role=tab]"))
      .filter((el) => (el as HTMLInputElement).type !== "hidden" && !el.closest("dialog:not([open]), [data-mini-jobs]"));
    for (const el of controls) {
      const f = el as unknown as HTMLInputElement;
      const box = el.matches("input[type=checkbox], input[type=radio]") ? el.closest("label") ?? f.labels?.[0] : null;
      if (!shown(box ?? el)) continue;
      const r = (box ?? el).getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) continue;
      if (run.touch) {
        // A link in a sentence is as tall as its line, and is meant to be.
        const inText = el.tagName === "A" && win.getComputedStyle(el).display === "inline" && tidy(el.parentElement?.textContent) !== tidy(el.textContent);
        const round = !box && el.matches("input[type=checkbox], input[type=radio]") ? 10 : 0;
        if (!inText && f.type !== "range" && !(el as HTMLButtonElement).disabled && (r.height + round < run.minTap || r.width + round < 24)) {
          add("tap", box ?? el, at, { px: Math.round(Math.min(r.height, r.width)), line: win.getComputedStyle(box ?? el).display === "inline" });
        }
      }
      // No name. What stands beside it, and what the page calls it, say what the name should be.
      const field = el.matches("input, select, textarea");
      const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => tidy(id ? doc.getElementById(id)?.textContent : "")).join("");
      const words = tidy(el.getAttribute("aria-label")) || by || tidy(el.getAttribute("title"))
        || (field ? tidy(f.placeholder) || Array.from(f.labels ?? []).map((l) => tidy(l.textContent)).join("") || (/^(?:button|submit|reset)$/.test(f.type) ? tidy(f.value) || "Send" : "")
          : tidy(el.textContent).replace(/^[×✕✖⋯⋮☰…]+$/, "") || tidy(Array.from(el.querySelectorAll("img[alt], svg title")).map((x) => x.getAttribute("alt") || x.textContent).join(" ")) || tidy(el.querySelector("[aria-label]")?.getAttribute("aria-label")));
      if (!words) {
        const prev = el.previousElementSibling ?? el.parentElement?.previousElementSibling;
        const near = field && prev && !prev.querySelector("input, select, textarea, button") ? tidy(prev.textContent).slice(0, 40) : "";
        const col = el.closest("td");
        const head = col ? tidy(col.closest("table")?.querySelectorAll("thead th")[Array.prototype.indexOf.call(col.parentElement?.children ?? [], col)]?.textContent).slice(0, 40) : "";
        add("name", el, at, { near: near || head, glyph: tidy(el.textContent).slice(0, 4), inForm: Boolean(el.closest("dialog, [role=dialog]")) });
      }
    }
    return boxes;
  };

  const measureColour = (root: Element, at: { screen: string; theme: string; opener?: string }) => {
    const styles = win.getComputedStyle(doc.documentElement);
    for (const { el, text } of texts(root)) {
      if (el.closest(":disabled, [aria-disabled=true], [inert]") || !/[\p{L}\p{N}]/u.test(text)) continue;
      const cs = win.getComputedStyle(el);
      // Crossed out is meant to stand back; words filled with a picture have no one colour.
      // style-ok: what the browser says for clear, compared and not drawn
      if (up(el).slice(0, 4).some((n) => win.getComputedStyle(n).textDecorationLine.includes("line-through")) || cs.getPropertyValue("-webkit-text-fill-color") === "rgba(0, 0, 0, 0)") continue;
      const ink = colour(cs.color);
      if (!ink) continue;
      const fade = up(el).reduce((n, x) => n * Number.parseFloat(win.getComputedStyle(x).opacity || "1"), 1);
      const size = Number.parseFloat(cs.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
      const read = (c: Rgba, back: Rgba) => ratioOf(over([c[0], c[1], c[2], c[3] * fade], back), back);
      const first = behind(up(el));
      if (!first || read(ink, first) >= need) continue;
      // Looked at again where it stands: what is behind it may be a part that does not hold it (a bar under its number).
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const stack = doc.elementsFromPoint(Math.min(win.innerWidth - 2, Math.max(1, r.left + Math.min(r.width / 2, 40))), r.top + r.height / 2);
      const i = stack.indexOf(el);
      const back = i >= 0 ? behind(stack.slice(i)) : first;
      if (!back) continue;
      const ratio = read(ink, back);
      if (ratio >= need) continue;
      // The accent and its own ink are the person's choice for all of Mini, and are kept as they are.
      const is = (v: string, c: Rgba) => { const x = colour(styles.getPropertyValue(v).trim()); return x !== null && [0, 1, 2].every((n) => Math.abs(x[n as 0] - c[n as 0]) < 2); };
      if (fade > 0.95 && ratio >= 2.8 && ((is("--on-accent", ink) && is("--accent", back)) || is("--accent", ink))) continue;
      const ok = textVars.filter((v) => { const c = colour(styles.getPropertyValue(v).trim()); return c !== null && c[3] > 0.9 && read(c, back) >= need; });
      add("faint", el, at, { ratio: Math.round(ratio * 10) / 10, ok, words: text.slice(0, 60) });
    }
  };

  /** A screen with nothing on it but its title and buttons. */
  const isBlank = (root: Element) => {
    const skip = (el: Element) => Boolean(el.closest("header, nav, [role=tablist], h1, h2, button, [role=button], a, dialog, footer, .toast"));
    if (Array.from(root.querySelectorAll("input:not([type=hidden]), select, textarea")).some((el) => shown(el) && !skip(el))) return false;
    if (Array.from(root.querySelectorAll("svg, canvas, img, video")).some((el) => { const r = el.getBoundingClientRect(); return r.width >= 60 && r.height >= 60 && shown(el); })) return false;
    if (Array.from(root.querySelectorAll("button, [role=button]")).filter((el) => shown(el) && !el.closest("header, nav, [role=tablist]")).length >= 4) return false;
    return !texts(root).some((t) => !skip(t.el) && t.text.length > 1);
  };

  const themed = (theme: string) => { doc.documentElement.classList.toggle("dark", theme === "dark"); doc.documentElement.dataset.theme = theme; };
  let forms = 0;
  const look = async () => {
    const names = tabsOf(doc, cfg.max).map(nameOf);
    for (const screen of names.length ? names : [""]) {
      if (screen && goTo(screen)) await wait(run.wait);
      win.scrollTo(0, 0);
      const first = run.themes[0] ?? "light";
      themed(first);
      if (doc.body) {
        rest();
        measureShape(doc.body, { screen, theme: first });
        if (isBlank(doc.body)) add("blank", doc.body, { screen, theme: first }, { words: "", empty: run.empty }, "");
        for (const theme of run.themes) { themed(theme); await wait(20); rest(); measureColour(doc.body, { screen, theme }); }
      }
      themed(first);
      // The forms that adding something opens: where most fields are.
      if (!run.forms) continue;
      for (const label of openers().slice(0, 2).map(said)) {
        const b = openers().find((x) => said(x) === label);
        if (!b || dialogs().length) continue;
        try { b.click(); } catch { continue; }
        await wait(run.wait);
        const box = dialogs()[0];
        if (!box) continue;
        forms += 1;
        rest();
        measureShape(box, { screen, theme: first, opener: label });
        for (const theme of run.themes) { themed(theme); await wait(20); rest(); measureColour(box, { screen, theme, opener: label }); }
        themed(first);
        shut();
        await wait(60);
        if (dialogs().length) return names;
      }
    }
    return names;
  };
  const NOT = /delete|remove|clear|reset|erase|discard/i;
  const pressable = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLButtonElement>("button, [role=button], input[type=button], input[type=submit]"))
    .filter((b) => shown(b) && !b.disabled && b.getAttribute("role") !== "tab" && !NOT.test(`${said(b)} ${b.className} ${b.title} ${b.dataset.act ?? ""} ${b.dataset.action ?? ""}`));
  const press = async () => {
    const names = tabsOf(doc, cfg.max).map(nameOf);
    for (const screen of names.length ? names : [""]) {
      if (screen && goTo(screen)) await wait(run.wait);
      const done = new Set<string>();
      for (let n = 0; n < 12; n++) {
        const next = pressable(doc.body).find((b) => !b.closest("dialog, [role=dialog]") && !done.has(`${selOf(b)}|${said(b)}`));
        if (!next) break;
        done.add(`${selOf(next)}|${said(next)}`);
        next.click();
        await wait(50);
        const box = dialogs()[0];
        if (!box) continue;
        // Filled in and sent off, as a person would.
        for (const f of Array.from(box.querySelectorAll<HTMLInputElement>("input, textarea"))) {
          if (f.value || !shown(f) || /^(?:checkbox|radio|file|range|color|hidden)$/.test(f.type)) continue;
          f.value = f.type === "number" ? "3" : f.type === "date" ? "2026-01-15" : f.type === "time" ? "09:30" : /^(?:month|week|datetime-local|email|url)$/.test(f.type) ? "" : "Test";
          f.dispatchEvent(new win.Event("input", { bubbles: true }));
          f.dispatchEvent(new win.Event("change", { bubbles: true }));
        }
        const send = pressable(box).filter((b) => !/^(?:cancel|close|×|✕)/i.test(said(b))).pop();
        if (send) { send.click(); await wait(50); }
        shut();
        await wait(30);
      }
    }
    return names;
  };
  const begin = () => {
    win.setTimeout(() => {
      (run.press ? press() : look()).catch(() => tabsOf(doc, cfg.max).map(nameOf)).then((names) => post({ type: "test-report", screens: names, seen, parts, forms }));
    }, run.settle);
  };
  if (doc.readyState === "complete") begin(); else win.addEventListener("load", begin);
}
