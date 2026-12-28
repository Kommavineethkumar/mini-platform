// Long text in a made app: what a person types in a notes field (a table's field of type "long"), shown with its headings, lists, links
// and the names of teammates (docs/design/builder-app-long-text.md). `mini.long(text)` gives the element that shows it, and
// `mini.long(textarea)` the small buttons for a field it is typed in. Mini's own forms and windows use both.
//
// What is kept stays the plain text that was typed, so a search, a spreadsheet, the Agent and an older copy of the app read it as before.
// Everything of the person's reaches the page as text, never as markup, and a link opens through `mini.open` (links.ts): Mini shows the
// whole address and asks.
//
// One closed function, serialised with `toString()` for the page: nothing outside its own body.
import { OPEN_URL_MAX } from "./links";
import type { TableSpec } from "./records";

export const hasLong = (tables: readonly TableSpec[]): boolean => tables.some((t) => t.fields.some((f) => f.type === "long"));

/** The buttons' names, in the order `bar` takes them. A form in another language hands over its own (blocks.ts `fields`). */
export const LONG_WORDS = ["Heading", "List", "Numbered list", "Link", "Name a teammate", "Paste a web address", "Add", "Text style"] as const;

/** For the app's page, and for Mini's window over it, which has a root of its own (openRecord.ts). The colors are the app's. */
export const LONG_CSS = [
  ".mini-long{display:grid;gap:8px;min-width:0;margin:0;white-space:normal;overflow-wrap:anywhere;text-align:start}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-long :is(h3,h4,p,ul,ol,li){margin:0;color:inherit;font:inherit;letter-spacing:normal;text-transform:none}",
  ".mini-long :is(h3,h4){font-weight:600;text-wrap:balance}.mini-long h3{font-size:1.125em;line-height:1.35}.mini-long :is(h3,h4):not(:first-child){margin-top:6px}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-long :is(p,li){white-space:pre-wrap}",
  ".mini-long :is(ul,ol){display:grid;gap:4px;padding:0;padding-inline-start:1.5em}.mini-long ul{list-style:disc}.mini-long ol{list-style:decimal}.mini-long li{display:list-item}.mini-long li>:is(ul,ol){margin-top:4px}.mini-long li::marker{color:var(--muted,currentColor);font-variant-numeric:tabular-nums}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-long a{color:var(--accent,LinkText);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:2px;border-radius:3px;cursor:pointer}.mini-long a:hover{text-decoration-thickness:2px}.mini-long a:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-long .mini-at{padding:1px 6px;border-radius:999px;background:var(--accent-soft,transparent);color:var(--accent,inherit);font-weight:500;white-space:nowrap}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-long [role=status]:not(:empty){margin-inline-start:6px;color:var(--muted,inherit)}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  "@media print{.mini-long a{color:inherit}.mini-long a[data-at]::after{content:' (' attr(data-at) ')'}.mini-long [role=status]{display:none}.mini-long :is(h3,h4){break-after:avoid}}",
  ".mini-write{display:flex;align-items:center;justify-content:space-between;gap:2px 8px;min-width:0}.mini-write>label{flex:none;max-width:60%}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-bar{display:flex;align-items:center;justify-content:flex-end;gap:2px;flex:1;min-width:0;height:28px}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-bar button{flex:none;display:grid;place-items:center;box-sizing:border-box;width:28px;min-width:0;height:28px;min-height:0;margin:0;padding:0;border:0;border-radius:8px;background:none;color:var(--muted,inherit);font:inherit;font-weight:500;cursor:pointer;transition:background-color 150ms,color 150ms}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-bar button:hover,.mini-bar button[aria-selected=true]{background:var(--accent-soft,transparent);color:var(--accent,inherit)}.mini-bar button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:-2px}",
  ".mini-bar [role=listbox]{display:flex;gap:2px;min-width:0;overflow-x:auto;scrollbar-width:none}.mini-bar :is([role=option],.mini-add){width:auto;padding:0 10px}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-write .mini-bar input{box-sizing:border-box;flex:1;width:auto;max-width:280px;min-width:0;height:28px;min-height:0;margin:0;padding:0 10px;border:1px solid var(--border,currentColor);border-radius:8px;background:var(--card,transparent);color:inherit;font:inherit}.mini-write .mini-bar input:focus{outline:2px solid var(--accent,Highlight);outline-offset:-1px}.mini-write .mini-bar input[aria-invalid=true]{border-color:var(--danger,currentColor);outline-color:var(--danger,currentColor)}", // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mini-bar .mini-said{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
  "@media (pointer:coarse){.mini-bar,.mini-bar button,.mini-write .mini-bar input{height:44px}.mini-bar button{width:44px}}",
  "@media (prefers-reduced-motion:reduce){.mini-bar button{transition:none}}",
].join("");

/** On paper (takeOutPanel.ts), where everything the app says about its elements was taken back first. */
export const longPaper = (P: string): string =>
  [
    `${P} .mini-long>*+*{margin-top:6px}`, // style-ok: on paper
    `${P} .mini-long :is(h3,h4,p,ul,ol){margin-bottom:0}${P} .mini-long :is(p,ul,ol):first-child,${P} .mini-long :is(h3,h4):first-child{margin-top:0}`,
    `${P} .mini-long h3{font-size:14px;line-height:1.35}${P} .mini-long h4{font-size:12px;line-height:1.35}${P} .mini-long :is(h3,h4){font-weight:600;break-after:avoid}`, // style-ok: headings on paper
    `${P} .mini-long :is(p,li){white-space:pre-line}${P} .mini-long :is(ul,ol){padding-left:20px}${P} .mini-long li+li,${P} .mini-long li>:is(ul,ol){margin-top:2px}`, // style-ok: on paper
    `${P} .mini-long a{color:inherit;text-decoration:underline}${P} .mini-long a[data-at]::after{content:" (" attr(data-at) ")"}${P} .mini-long .mini-at{font-weight:600}`,
  ].join("");

/** The source the page runs before the app's script when a table has a long field, or "" (surfaces.ts `surfaceBootSource`). */
export function longBootSource(tables: readonly TableSpec[]): string {
  if (!hasLong(tables)) return "";
  return `\n(${bootLong.toString()})(window,${JSON.stringify({ css: LONG_CSS, max: OPEN_URL_MAX, words: LONG_WORDS })});`;
}

type Mini = { people?(): { name: string }[]; open?(url: string): Promise<string> };

export function bootLong(win: Window & { __mb?: unknown }, cfg: { css: string; max: number; words: readonly string[] }) {
  const mb = win.__mb as { plug?: (plug: (host: unknown, local: unknown, fail: unknown, mini: () => Mini) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;
  const Url = (win as unknown as { URL?: typeof URL }).URL || URL;
  // First in the head, so the app's own rules can say otherwise.
  const style = doc.createElement("style");
  style.textContent = cfg.css;
  (doc.head ?? doc.documentElement).prepend(style);
  let mini: () => Mini = () => ({});
  const letter = /[\p{L}\p{N}_]/u;
  const teammates = (): string[] => {
    try {
      return Array.from(new Set((mini().people?.() ?? []).map((p) => String(p.name).trim()).filter(Boolean)));
    } catch {
      return [];
    }
  };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  // ---- reading ----

  /** The whole address, or "" for what is none that Mini opens. */
  const address = (s: string): string => {
    try {
      const url = new Url(/^www\./i.test(s) ? `https://${s}` : s);
      return /^https?:$/.test(url.protocol) && url.hostname && !url.username && !url.password && url.href.length <= cfg.max ? url.href : "";
    } catch {
      return "";
    }
  };
  const link = (at: string, words: string): HTMLElement => {
    const a = el("a", "", words);
    // Not an address for the browser to follow: a press asks Mini to open it.
    a.setAttribute("role", "link");
    a.tabIndex = 0;
    a.title = at;
    if (words !== at && !at.includes(words)) a.dataset.at = at;
    const out = el("span");
    out.append(a);
    let said: HTMLElement | null = null;
    const go = (e: Event) => {
      e.preventDefault();
      // On a card or a row that opens something itself, only the link was meant.
      e.stopPropagation();
      if (!said) {
        said = el("span");
        said.setAttribute("role", "status");
        out.append(said);
      }
      const word = said;
      void mini().open?.(at).then((why) => { word.textContent = why; });
    };
    a.addEventListener("click", go);
    a.addEventListener("keydown", (e) => { if (e.key === "Enter") go(e); });
    return out;
  };
  /** One line's words into `to`: links and names among them. */
  const inline = (to: HTMLElement, s: string, names: readonly string[]) => {
    const find = /\[([^[\]\n]{1,300})\]\(((?:https?:\/\/|www\.|[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}(?=[/?#)]))(?:[^\s()]|\([^\s()]*\))*)\)|((?:https?:\/\/|www\.)[^\s<>"]+)|@/gi;
    let from = 0;
    const text = (end: number) => { if (end > from) to.append(s.slice(from, end)); };
    for (let m = find.exec(s); m; m = find.exec(s)) {
      const at = m.index;
      const before = s.charAt(at - 1);
      if (m[1] !== undefined) {
        const url = address((m[2] ?? "").replace(/^(?!https?:)/i, "https://"));
        if (!url) continue;
        // Words that read as another address than the one behind them would mislead: the address itself is shown.
        const says = /^\s*(?:https?:|www\.|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:[/\s]|$))/i.test(m[1]) && address(m[1].trim().replace(/^(?!https?:)/i, "https://")) !== url;
        text(at);
        to.append(link(url, says ? url : m[1]));
        from = find.lastIndex;
      } else if (m[3] !== undefined) {
        if (letter.test(before)) continue;
        // The full stop after an address is the sentence's, and so is a bracket that was opened before it.
        let raw = m[3];
        for (;;) {
          const end = raw.slice(-1);
          const open = { ")": "(", "]": "[", "}": "{" }[end];
          if (/[.,;:!?'"*_\u2019\u201d\u00bb\u3002\u3001\uff0c]/.test(end) || (open && raw.split(end).length > raw.split(open).length)) raw = raw.slice(0, -1);
          else break;
        }
        const url = address(raw);
        if (!url || !/^(?:https?:\/\/|www\.)./i.test(raw)) continue;
        text(at);
        to.append(link(url, raw));
        from = at + raw.length;
        find.lastIndex = from;
      } else {
        if (letter.test(before)) continue;
        const name = names.find((n) => s.slice(at + 1, at + 1 + n.length).toLowerCase() === n.toLowerCase() && !letter.test(s.charAt(at + 1 + n.length)));
        if (!name) continue;
        text(at);
        to.append(el("span", "mini-at", `@${name}`));
        from = at + 1 + name.length;
        find.lastIndex = from;
      }
    }
    text(s.length);
  };

  /** A line of a list: how far in, its mark, its number, and what it says. */
  const itemOf = (line: string) => {
    const m = /^([ \t]*)(?:([-*\u2022\u2013])|(\d{1,3})[.)])[ \t]+(\S.*)$/.exec(line);
    return m ? { deep: (m[1] ?? "").replace(/\t/g, "    ").length, n: m[3], text: m[4] ?? "" } : null;
  };
  const draw = (value: unknown): HTMLElement => {
    const out = el("div", "mini-long");
    const names = teammates().sort((a, b) => b.length - a.length);
    let lines: string[] = [];
    /** The lists that are open, the outermost first. */
    let open: { deep: number; list: HTMLElement; last: HTMLElement }[] = [];
    const flush = () => {
      if (lines.length) {
        const p = el("p");
        inline(p, lines.join("\n"), names);
        out.append(p);
      }
      lines = [];
    };
    const all = String(value ?? "").replace(/\r\n?/g, "\n").split("\n");
    all.forEach((line, i) => {
      if (!line.trim()) {
        flush();
        // A list goes on after an empty line when the next thing is one more of it.
        if (!itemOf(all.slice(i + 1).find((l) => l.trim()) ?? "")) open = [];
        return;
      }
      const head = /^ {0,3}(#{1,3})[ \t]+(\S.*)$/.exec(line);
      const item = head ? null : itemOf(line);
      if (item) {
        flush();
        const kind = item.n === undefined ? "ul" : "ol";
        while (open.length && item.deep < (open[open.length - 1]?.deep ?? 0)) open.pop();
        let at = open[open.length - 1];
        const deeper = at && item.deep > at.deep + 1 && open.length < 4;
        if (!at || deeper || at.list.localName !== kind) {
          if (at && !deeper) open.pop();
          const into = deeper ? at?.last : open[open.length - 1]?.last;
          const list = el(kind);
          (into ?? out).append(list);
          at = { deep: item.deep, list, last: list };
          open.push(at);
        }
        const li = el("li");
        // The number that was typed, whatever came before it.
        if (item.n !== undefined) (li as HTMLLIElement).value = Number(item.n);
        inline(li, item.text, names);
        at.list.append(li);
        at.last = li;
        return;
      }
      const last = open[open.length - 1]?.last;
      if (last && !head && /^[ \t]{2,}/.test(line)) {
        last.append("\n");
        inline(last, line.trim(), names);
        return;
      }
      open = [];
      if (head) {
        flush();
        const h = el(head[1] === "#" ? "h3" : "h4");
        inline(h, (head[2] ?? "").replace(/[ \t]+#+[ \t]*$/, ""), names);
        out.append(h);
      } else lines.push(line);
    });
    flush();
    return out;
  };

  // ---- writing ----

  const ICONS: Record<string, string> = {
    Heading: "M6 5v14M18 5v14M6 12h12",
    List: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
    "Numbered list": "M10 6h10M10 12h10M10 18h10M4 4.5l1.5-.8V9M3.8 15.6c.3-1.5 2.7-1.3 2.5.2-.1.9-1.5 1.6-2.5 2.9h2.7",
    Link: "M10 13.5a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4M14 10.5a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4",
    "Name a teammate": "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 8v5.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1",
  };
  const bars = new WeakMap<HTMLTextAreaElement, HTMLElement>();
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

  const bar = (field: HTMLTextAreaElement, given?: unknown): HTMLElement => {
    const had = bars.get(field);
    if (had) return had;
    const said = Array.isArray(given) ? given : [];
    const words = cfg.words.map((w, i) => String(said[i] ?? w));
    const box = el("div", "mini-bar");
    bars.set(field, box);
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", words[7] ?? "");
    const status = el("span", "mini-said");
    status.setAttribute("role", "status");
    let names: string[] = [];
    let on = 0;
    /** Where the @ stands whose names were sent away with Escape. */
    let away = -1;

    /** Puts `text` in place of what stands there, as if it was typed, so Undo takes it back. */
    const put = (from: number, to: number, text: string, start = from + text.length, end = start) => {
      const want = field.value.slice(0, from) + text + field.value.slice(to);
      field.focus({ preventScroll: true });
      field.setSelectionRange(from, to);
      try {
        if (text) doc.execCommand("insertText", false, text);
        else if (to > from) doc.execCommand("delete");
      } catch {
        // Below it is put in without it.
      }
      if (field.value !== want) {
        field.value = want;
        const Ev = (win as unknown as { Event?: typeof Event }).Event || Event;
        field.dispatchEvent(new Ev("input", { bubbles: true }));
      }
      field.setSelectionRange(start, end);
    };
    const lineAt = (at: number) => field.value.lastIndexOf("\n", at - 1) + 1;
    const lineEnd = (at: number) => { const n = field.value.indexOf("\n", at); return n < 0 ? field.value.length : n; };

    /** The chosen lines become a heading, or a list; pressed again, they are plain once more. */
    const lines = (kind: "h" | "ul" | "ol") => {
      const from = lineAt(field.selectionStart);
      const to = lineEnd(Math.max(field.selectionStart, field.selectionEnd - 1));
      const now = field.value.slice(from, to).split("\n");
      const is = (l: string) => (kind === "h" ? /^#{1,3}[ \t]/.test(l) : kind === "ul" ? /^[ \t]*[-*\u2022\u2013][ \t]/.test(l) : /^[ \t]*\d{1,3}[.)][ \t]/.test(l));
      const some = now.filter((l) => l.trim());
      const off = some.length > 0 && some.every(is);
      let n = 0;
      const next = now.map((l) => {
        if (!l.trim() && now.length > 1) return l;
        const [, deep = "", rest = ""] = /^([ \t]*)(?:(?:[-*\u2022\u2013]|\d{1,3}[.)]|#{1,3})[ \t]+)?([\s\S]*)$/.exec(l) ?? [];
        if (off) return deep + rest;
        return kind === "h" ? `# ${rest}` : kind === "ul" ? `${deep}- ${rest}` : `${deep}${++n}. ${rest}`;
      });
      const text = next.join("\n");
      const one = now.length === 1;
      const caret = one ? Math.max(from, field.selectionEnd + text.length - (now[0] ?? "").length) : from + text.length;
      put(from, to, text, one ? caret : from, caret);
    };

    const icon = (i: number, press: () => void): HTMLButtonElement => {
      const b = el("button");
      b.type = "button";
      b.title = words[i] ?? "";
      b.setAttribute("aria-label", words[i] ?? "");
      const NS = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(NS, "svg");
      const path = doc.createElementNS(NS, "path");
      for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
      path.setAttribute("d", ICONS[cfg.words[i] ?? ""] ?? "");
      svg.append(path);
      b.append(svg);
      b.addEventListener("click", press);
      return b;
    };
    // The field keeps what is chosen in it while a button is pressed.
    box.addEventListener("pointerdown", (e) => { if ((e.target as Element).closest?.("button")) e.preventDefault(); });
    box.addEventListener("mousedown", (e) => { if ((e.target as Element).closest?.("button")) e.preventDefault(); });
    // One stop for Tab, and the arrows from there.
    box.addEventListener("keydown", (e) => {
      const all = Array.from(box.querySelectorAll("button"));
      const at = all.indexOf(e.target as HTMLButtonElement);
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (at < 0 || !step || box.querySelector("input")) return;
      e.preventDefault();
      const to = all[(at + step + all.length) % all.length];
      for (const b of all) b.tabIndex = b === to ? 0 : -1;
      to?.focus();
    });

    const rest = () => {
      names = [];
      status.textContent = "";
      const all = [icon(0, () => lines("h")), icon(1, () => lines("ul")), icon(2, () => lines("ol")), icon(3, ask)];
      if (teammates().length) {
        all.push(icon(4, () => {
          const at = field.selectionStart;
          away = -1;
          put(at, field.selectionEnd, letter.test(field.value.charAt(at - 1)) ? " @" : "@");
          look();
        }));
      }
      all.forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
      box.replaceChildren(...all, status);
    };

    /** A place for the address, where the buttons were. The words that were chosen become the link. */
    const ask = () => {
      const [from, to] = [field.selectionStart, field.selectionEnd];
      const picked = field.value.slice(from, to);
      const input = el("input");
      input.type = "text";
      input.inputMode = "url";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.placeholder = words[5] ?? "";
      input.setAttribute("aria-label", words[5] ?? "");
      const add = el("button", "mini-add", words[6]);
      add.type = "button";
      const done = () => {
        const typed = input.value.trim();
        const url = address(/^https?:\/\//i.test(typed) ? typed : /^[^\s:/@]+\.[^\s:/@]{2,}(?:[/?#]\S*)?$/.test(typed) ? `https://${typed}` : "");
        if (!url) {
          input.setAttribute("aria-invalid", "true");
          input.focus();
          return;
        }
        rest();
        const words = picked.replace(/[[\]\n]+/g, " ").trim();
        // Brackets in the address would end it too soon.
        const safe = url.replace(/\(/g, "%28").replace(/\)/g, "%29");
        const lead = !words && letter.test(field.value.charAt(from - 1)) ? " " : "";
        put(from, to, words && !address(words) ? `[${words}](${safe})` : `${lead}${url}${/^\S/.test(field.value.slice(to)) ? " " : ""}`);
      };
      add.addEventListener("click", done);
      input.addEventListener("input", (e) => { e.stopPropagation(); input.removeAttribute("aria-invalid"); });
      input.addEventListener("change", (e) => e.stopPropagation());
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); done(); }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); rest(); field.focus(); field.setSelectionRange(from, to); }
      });
      // Left empty, it goes away by itself.
      input.addEventListener("blur", () => setTimeout(() => { if (input.isConnected && !input.value.trim() && !box.contains((box.getRootNode() as Document).activeElement)) rest(); }, 0));
      box.replaceChildren(input, add, status);
      input.focus();
    };

    // ---- names ----

    /** The @ the caret stands behind, and what was typed after it. */
    const asked = () => {
      if (field.selectionStart !== field.selectionEnd) return null;
      const m = /(^|[^\p{L}\p{N}_@])@([^\n@]{0,40})$/u.exec(field.value.slice(Math.max(0, field.selectionStart - 42), field.selectionStart));
      return m ? { at: field.selectionStart - (m[2] ?? "").length - 1, q: m[2] ?? "" } : null;
    };
    const pick = (name: string | undefined) => {
      const a = asked();
      rest();
      if (a && name) put(a.at, field.selectionStart, `@${name}${/^[\s.,;:!?)]/.test(field.value.slice(field.selectionStart)) ? "" : " "}`);
    };
    const show = () => {
      const list = el("div");
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", words[4] ?? "");
      list.append(...names.map((n, i) => {
        const b = el("button", "", n);
        b.type = "button";
        b.tabIndex = -1;
        b.setAttribute("role", "option");
        b.setAttribute("aria-selected", String(i === on));
        b.addEventListener("click", () => pick(n));
        return b;
      }));
      status.textContent = `${names[on]}, ${on + 1} / ${names.length}`;
      box.replaceChildren(list, status);
      list.children[on]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    const look = () => {
      const a = asked();
      const q = fold(a?.q ?? "");
      if (a?.at !== away) away = -1;
      const found = !a || a.at === away || /^\s/.test(q) ? [] : teammates().filter((n) => { const f = fold(n); return f !== q.trim() && (f.startsWith(q) || f.includes(` ${q}`)); }).slice(0, 6);
      if (!found.length) {
        if (names.length) rest();
        return;
      }
      if (found.join("\n") === names.join("\n")) return;
      names = found;
      on = 0;
      show();
    };
    field.addEventListener("input", look);
    field.addEventListener("click", look);
    field.addEventListener("keyup", (e) => { if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) look(); });
    field.addEventListener("blur", () => { if (names.length) rest(); });

    field.addEventListener("keydown", (e) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (names.length) {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) {
          e.preventDefault();
          on = (on + step + names.length) % names.length;
          show();
        } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          pick(names[on]);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          away = asked()?.at ?? -1;
          rest();
        }
        return;
      }
      if (e.key !== "Enter" || e.shiftKey || field.selectionStart !== field.selectionEnd) return;
      // One more of the list; on an empty one, the list is over.
      const at = field.selectionStart;
      const from = lineAt(at);
      const m = /^([ \t]*)(?:([-*\u2022\u2013])|(\d{1,3})([.)]))([ \t]+)/.exec(field.value.slice(from, lineEnd(at)));
      if (!m || at < from + m[0].length) return;
      e.preventDefault();
      if (!field.value.slice(from + m[0].length, lineEnd(at)).trim()) put(from, lineEnd(at), "");
      else put(at, at, `\n${m[1]}${m[2] ?? `${Number(m[3]) + 1}${m[4]}`}${m[5]}`);
    });
    // An address pasted over some words is the link of those words.
    field.addEventListener("paste", (e) => {
      const url = String(e.clipboardData?.getData("text/plain") ?? "").trim();
      const [from, to] = [field.selectionStart, field.selectionEnd];
      const picked = field.value.slice(from, to).trim();
      if (!picked || /[\n[\]]/.test(picked) || address(picked) || !/^https?:\/\/\S+$/i.test(url) || !address(url)) return;
      e.preventDefault();
      put(from, to, `[${picked}](${url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
    });
    rest();
    return box;
  };

  mb.plug((_host, _local, _fail, all) => {
    mini = all;
    const long = (what: unknown, given?: unknown) => (what && (what as Element).localName === "textarea" ? bar(what as HTMLTextAreaElement, given) : draw(what));
    return { long: Object.assign(long, { css: cfg.css, words: cfg.words }) };
  });
}
