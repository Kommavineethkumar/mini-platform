// What a made app says when a record did something by itself (sdk/types/recordRules.ts; docs/design/builder-app-records.md, "What happens
// by itself"): one quiet line at the foot of the page, for the person whose change started it, with what puts it back. The same
// words stand in `mini.table(name).why(id)`, for as long as what was set is still there.
//
// Drawn in a shadow root, so the app's styles do not reach it. Serialised into the page with `toString()`: nothing here may reference
// anything outside its own body. Pure: no DOM at module level.
import type { RuleTools } from "@mini/types/recordRules";
import { recordWords } from "./openRecord";
import type { AppRecord, TableSpec } from "./records";

type Words = ReturnType<typeof recordWords>;
type NameOf = (table: string, id: string) => string;

export function actedLine(doc: Document, words: Words, acts: RuleTools) {
  /** Long enough to read and reach for. It waits while the pointer or the focus is on it. */
  const SHOWN = 9000;
  const css = [
    ":host{all:initial;position:fixed;inset:auto 0 0 0;z-index:2147482900;display:flex;justify-content:center;padding:0 12px 16px;pointer-events:none}", // style-ok: drawn inside the made app, in its own colours
    "section{pointer-events:auto;box-sizing:border-box;max-width:min(520px,100%);display:flex;align-items:center;gap:4px 12px;padding:8px 8px 8px 16px;border:1px solid var(--border,currentColor);border-radius:16px;background:var(--card,Canvas);color:var(--text,CanvasText);box-shadow:0 12px 40px rgba(0,0,0,.16);font:400 calc(13px*var(--text-scale,1))/1.45 var(--font-ui,var(--font,system-ui,-apple-system,\"Segoe UI\",sans-serif))}", // style-ok: drawn inside the made app, in its own colours
    "div{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}",
    "p{flex:none;display:flex;gap:2px;margin:0}", // style-ok: drawn inside the made app, in its own colours
    "button{min-width:32px;min-height:32px;padding:0 10px;border:0;border-radius:10px;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}", // style-ok: drawn inside the made app, in its own colours
    "button:hover{background:color-mix(in srgb,currentColor 8%,transparent)}",
    "button[data-close]{padding:0;font-weight:400;font-size:calc(18px*var(--text-scale,1));line-height:1;color:var(--muted,inherit)}", // style-ok: drawn inside the made app, in its own colours
    "button:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:1px}", // style-ok: drawn inside the made app, in its own colours
    "@media (pointer:coarse){button{min-width:44px;min-height:44px}}", // style-ok: drawn inside the made app, in its own colours
    "@media (prefers-reduced-motion:no-preference){section{animation:up .18s ease-out}@keyframes up{from{opacity:0;transform:translateY(8px)}}}", // style-ok: drawn inside the made app, in its own colours
    "@media print{:host{display:none}}",
  ].join("\n");

  /** "Stage became Won, so Owner is Priya and Follow-up is 31 December 2026." "" where nothing of it stands. */
  const said = (t: TableSpec, r: AppRecord, nameOf: NameOf): string => {
    const field = (name: string) => t.fields.find((f) => f.name === name);
    const value = (name: string): string => {
      const f = field(name), v = f ? (f.type === "long" ? words.plain(r[name]) : words.said(f, r, nameOf)).replace(/\s+/g, " ").trim() : "";
      const short = v.length > 80 ? `${v.slice(0, 79).trimEnd()}…` : v;
      return !short ? "empty" : f?.type === "long" || (f?.type === "text" && short.length > 24) ? `“${short}”` : short;
    };
    const and = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
    return acts
      .live(r)
      .flatMap((d) => {
        const by = field(d.field), sets = t.fields.filter((f) => f.name in d.set);
        return by && sets.length > 0 ? [`${words.label(by)} ${d.from === null ? "is" : "became"} ${value(d.field)}, so ${and(sets.map((f) => `${words.label(f)} is ${value(f.name)}`))}.`] : [];
      })
      .join(" ");
  };

  let host: HTMLElement | null = null;
  let line: HTMLElement | null = null;
  let on: { t: TableSpec; id: string; text: string; since: unknown; nameOf: NameOf } | null = null;
  /** When the record last did something by itself: the line is about that time only. */
  const since = (r: AppRecord) => (r._auto as { at?: unknown } | null | undefined)?.at;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  /** Where the focus was before it came to the line: it goes back there. */
  let back: HTMLElement | null = null;
  const away = () => {
    stop();
    on = null;
    const held = !!host && doc.activeElement === host;
    host?.remove();
    if (held && back?.isConnected) back.focus();
    back = null;
  };
  const wait = () => {
    stop();
    timer = setTimeout(away, SHOWN);
  };
  /** Over an open dialog, whose page takes no press meanwhile, and above a line of the app's own, or of Mini's about saving. */
  const place = () => {
    if (!host || !doc.body) return;
    const to = Array.from(doc.querySelectorAll("dialog[open]")).pop() ?? doc.body;
    if (host.parentNode !== to) to.appendChild(host);
    const tall = doc.defaultView?.innerHeight ?? 0;
    const tops = Array.from(doc.querySelectorAll<HTMLElement>(".toast[data-shown],.toast[data-open],[data-mini-toast],[data-mini-quick-said],[data-mini-saves]"))
      .map((e) => (e.shadowRoot?.querySelector("section") ?? e).getBoundingClientRect())
      .filter((b) => b.height > 0 && b.bottom > tall - 160)
      .map((b) => tall - b.top);
    host.style.paddingBottom = `${Math.max(16, ...tops.map((n) => n + 8))}px`;
  };
  const draw = (text: string, undo?: () => unknown) => {
    if (!host) {
      host = doc.createElement("div");
      host.setAttribute("data-mini-acted", "");
      const root = host.attachShadow({ mode: "open" });
      const style = doc.createElement("style");
      style.textContent = css;
      line = doc.createElement("section");
      line.setAttribute("role", "status");
      for (const e of ["pointerenter", "focusin"]) line.addEventListener(e, stop);
      line.addEventListener("focusin", (e) => {
        const was = (e as FocusEvent).relatedTarget as HTMLElement | null;
        if (was && !line?.contains(was)) back = was;
      });
      for (const e of ["pointerleave", "focusout"]) line.addEventListener(e, () => { if (on || host?.isConnected) wait(); });
      line.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Escape") { e.stopPropagation(); away(); } });
      root.append(style, line);
    }
    const words = doc.createElement("div"), ways = doc.createElement("p");
    words.textContent = text;
    const button = (label: string, press: () => void) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", press);
      ways.append(b);
      return b;
    };
    if (undo)
      button("Undo", () => {
        try {
          undo();
          away();
        } catch (err) {
          on = null;
          draw(err instanceof Error ? err.message : "That could not be put back.");
        }
      });
    const x = button("×", away);
    x.setAttribute("data-close", "");
    x.setAttribute("aria-label", "Close");
    line?.replaceChildren(words, ways);
    place();
    wait();
    // The app's own line about the same change comes after it. Put away meanwhile, it stays away.
    setTimeout(() => { if (host?.isConnected) place(); }, 60);
  };

  return {
    said,
    /** Says what this change set, if it set something. */
    show(t: TableSpec, from: AppRecord | null, r: AppRecord, nameOf: NameOf, undo: () => unknown) {
      if (JSON.stringify(from?._auto ?? null) === JSON.stringify(r._auto ?? null)) return;
      const text = said(t, r, nameOf);
      if (!text) return;
      on = { t, id: r.id, text, since: since(r), nameOf };
      draw(text, undo);
    },
    /**
     * After any change: a line whose record is no longer so goes. Where a teammate changed one of the fields, it says what is left and its
     * Undo stays, for that is all it puts back.
     */
    look(one: (table: string, id: string) => AppRecord | undefined) {
      if (!on) return;
      const r = one(on.t.name, on.id), text = r ? said(on.t, r, on.nameOf) : "";
      if (!r || !text || since(r) !== on.since) return away();
      const words = line?.firstElementChild;
      if (text !== on.text && words) words.textContent = on.text = text;
      place();
    },
  };
}

/** The line as an expression for `recordBootSource`, where `tools` is in reach. "null" for an app whose records do nothing by themselves. */
export const actedSource = (tables: readonly TableSpec[]): string => (tables.some((t) => t.rules) ? `((doc)=>tools.acts?(${actedLine.toString()})(doc,(${recordWords.toString()})(tools),tools.acts):null)` : "null");
export type ActedMaker = (doc: Document) => ReturnType<typeof actedLine> | null;
