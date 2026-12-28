// Quick actions: the two or three things people do most with a record of a made app, one press away where the record stands. Its next
// step ("Talking", "Done"), taking what nobody has yet, and tomorrow for what is late or due today. Mini works them out from the
// table's declaration, so nobody sets them up, and they are the same in a row, on a card, in Mini's own window of a record, on the
// "Yours" page and in the launcher (docs/design/builder-app-quick-actions.md).
//
// `quickPlans` runs as the app is built and gives plain data. `quickActs` reads it, in the page and in the worker; `quickButtons`
// draws and saves, in the page alone. Those two are serialised with `toString()`: neither may reference anything outside its own body.
// Pure: no DOM at module level, no Preact.
import type { AppRecord, recordTools, TableField, TableSpec } from "./records";
import type { Tongue } from "./quickTongue";
import { yourRecords } from "./yours";

/** What of a table one press can change. */
export interface QuickPlan {
  /** The choice that says how far it is, and which words come next from each: two where someone is to say yes or no. */
  field?: string;
  steps?: Record<string, string[]>;
  /** The word that ends it, offered beside the next step, and the ones it is not offered from. */
  end?: string;
  /** Words that only the person in this field may set by one press. */
  by?: string;
  says?: string[];
  /** Who asked for it: they do not say yes to it themselves. */
  asked?: string[];
  /** A yes or no that finishes it, or the day it was finished, with the word for it. */
  done?: string;
  word?: string;
  /** `done` is a day: how much of it is kept, "2026-12-28" or "2026-12-28T09:30". */
  day?: number;
  /** Who does it, while a teammate can take what nobody has. */
  who?: string;
  /** The day it has to be done by. */
  due?: string;
  /** Words with which it is over: nothing is offered then. */
  over?: string[];
}
export type QuickPlans = Record<string, QuickPlan>;
export type QuickKind = "next" | "done" | "take" | "later";
export interface QuickAct {
  kind: QuickKind;
  /** On the button: the app's own word, or Mini's. */
  words: string;
  values: Record<string, unknown>;
  /** It ends the record's way. */
  ends?: boolean;
}

// Words that only matter here. The others are those the "Yours" page goes by (yours.ts).
/** No step on the way: a side track, an end nobody works towards, or how somebody finds that it goes ("Good", "At risk"). */
const ASIDE = /^(?:good|well|fine|fair|healthy|poor|bad|worn|damaged|at risk|watch|on track|off track|behind|lost|past|cancell?ed|called off|skipped|dropped|expired|archived|retired|sold|left|missing|blocked|on hold|paused|stuck|waiting(?: for .*)?|changes(?: .*)?|no longer .*|not .*|can t .*|cannot .*)$/;
const LOG = /\b(?:logs?|history)$/;
const DONE = /^(?:done|finished|completed?|closed|solved|resolved|fixed)$/;
/** Somebody says yes with it. */
const YES = /^(?:approved|agreed|accepted|granted|signed off|decided|go)$/;
/** A yes or no, or a day, that finishes a record. */
const TICK = /^(?:done|finished|completed?|solved|resolved|fixed|paid|returned|received|delivered|answered)$/;
const DOES = /^(?:who|who (?:does|has|takes|is doing|is on|looks after) (?:it|this|that)|(?:task |project )?(?:owner|assignee|doer|responsible|handler|helper|volunteer)|(?:person )?responsible(?: person)?|assigned(?: to)?|taken by|handled by|on it|doing it)$/;
const LATER = /\b(?:due|deadline|follow ?up|remind(?:er)?|next|by|target|call back|do on)\b/;
/** A day that somebody else set, or that the thing itself has. */
const FIXED = /\b(?:expir\w*|renew\w*|deliver\w*|ends?|cancel\w*|goes out|publish)\b/;

/** What each table's records can be done with, by its name. Tables with nothing to do are left out. `tongue`: the app's language, where it is not English (quickTongue.ts). */
export function quickPlans(tables: readonly TableSpec[], tongue?: Tongue | null): QuickPlans {
  const all = [...tables];
  // A field's name in the code is often English, or short; then what the page calls it says what it is.
  const labels = new Map<string, string>();
  const reads = (s: string) => tongue?.means(s) ?? (labels.has(s) ? tongue?.means(labels.get(s) ?? "") : undefined);
  const means = yourRecords({} as ReturnType<typeof recordTools>, undefined, null, tongue ? reads : undefined), { split, says } = means;
  const plans: QuickPlans = {};
  for (const t of all) {
    labels.clear();
    if (tongue) for (const f of t.fields) if (f.label) labels.set(f.name, f.label);
    // A line in a log says what happened, once.
    if (LOG.test(split(t.name)) || LOG.test(split(t.one))) continue;
    const k = means.of(t, all), field = (name = "") => t.fields.find((f) => f.name === name), plan: QuickPlan = {};
    const named = (f: TableField) => `${split(f.name)} | ${split(f.label ?? "")}`;
    const can = (f: TableField | undefined): f is TableField => !!f && !f.works && !f.repeat;
    const status = k.status.map(field).find((f) => can(f) && (f.options?.length ?? 0) > 1 && f.options?.some((o) => says.ends(o, f)));
    if (status?.options) {
      const options = status.options, over = options.filter((o) => says.ends(o, status));
      const nos = options.filter((o) => says(says.NO, o, status)), way = options.filter((o) => !nos.includes(o) && !says(ASIDE, o, status));
      const steps: Record<string, string[]> = {};
      // Something comes before the end of a way. "Decided, Thinking about it, Changed" only says how things are.
      if (over.some((o) => options.indexOf(o) > 0)) options.forEach((o, i) => {
        // What simply is as it is has no next step: "In use" is not on its way to "Sold", nor is a member that is a "Member".
        // Changes that were asked for lead back, not on.
        if (over.includes(o) || nos.includes(o) || says(says.STAYS, o, status) || split(o) === split(t.one) || says(/^change/, o, status)) return;
        const next = options.slice(i + 1).find((x) => way.includes(x));
        if (!next) return;
        // A yes comes with its no, so that neither is the easier one.
        const no = says(YES, next, status) ? nos[0] : undefined;
        steps[o] = no ? [next, no] : [next];
      });
      if (Object.keys(steps).length) {
        plan.field = status.name;
        plan.steps = steps;
        const word = options.filter((o) => says(YES, o, status) || nos.includes(o)), end = way.find((o) => says(DONE, o, status));
        // A long way has steps that would be skipped by mistake; a short one is mostly finished in one go.
        if (end && options.length < 5 && !word.length) plan.end = end;
        if (word.length) {
          const of = (as: string) => k.who.filter((w) => w.as === as && !w.from && field(w.name)?.type === "text" && !k.status.includes(w.name)).map((w) => w.name);
          plan.says = word;
          if (of("answers")[0]) plan.by = of("answers")[0];
          plan.asked = [...of("asked"), ...of("does")];
        }
        plan.over = over;
      }
    }
    const tick = [...k.ticks, ...k.days].map(field).find((f) => can(f) && (TICK.test(split(f.name).replace(/ (?:date|day|on|at)$/, ""))));
    if (!plan.field && tick) {
      const w = split(tick.label ?? tick.name).replace(/ (?:date|day|on|at)$/, "");
      plan.done = tick.name;
      plan.word = tongue?.says(TICK.test(w) ? w : "done") ?? (TICK.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : "Done");
      if (tick.type !== "yesno") plan.day = tick.type === "datetime" ? 16 : 10;
    }
    // Only what is worked through is taken, or put off.
    if (plan.field || plan.done) {
      const who = k.who.filter((w) => w.as === "does" && !w.from).map((w) => field(w.name)).find((f) => can(f) && f.type === "text" && !f.required && [f.name, f.label ?? ""].some((n) => DOES.test(split(n))));
      if (who) plan.who = who.name;
      const due = field(k.due);
      if (can(due) && !k.event && LATER.test(named(due)) && !FIXED.test(named(due))) plan.due = due.name;
      plans[t.name] = plan;
    }
  }
  return plans;
}

export interface QuickIo {
  now: Date;
  /** The person's name, where it is known and the records are shared. */
  me: string;
  /** Others have the records too, and nobody knows who this is. */
  unsaid?: boolean;
  /** Kinds that the place shows in another way. */
  skip?: readonly QuickKind[];
  most?: number;
}

/** What can be done with this record now, the first thing first. */
export function quickActs(plan: QuickPlan | undefined, r: Record<string, unknown>, io: QuickIo): QuickAct[] {
  if (!plan) return [];
  const plain = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const me = plain(io.me);
  const isMe = (v: unknown) => me !== "" && plain(v) !== "" && (plain(v) === me || me.startsWith(`${plain(v)} `));
  const at = plan.field ? String(r[plan.field] ?? "") : "";
  if ((plan.done && r[plan.done]) || plan.over?.includes(at)) return [];
  const day = (n: number) => {
    const d = new Date(io.now.getFullYear(), io.now.getMonth(), io.now.getDate() + n);
    return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const out: QuickAct[] = [];
  const free = !!plan.who && plain(r[plan.who]) === "";
  if (free && me && plan.who) out.push({ kind: "take", words: "Take it", values: { [plan.who]: io.me } });
  const mayNot = (word: string) => {
    if (!plan.says?.includes(word)) return false;
    // Private records are the person's own, and nobody else is there to answer.
    if (!me) return !!io.unsaid;
    if (plan.by) return !isMe(r[plan.by]);
    return r.mine === true || !!plan.asked?.some((f) => isMe(r[f]));
  };
  if (plan.field) {
    const next = (plan.steps?.[at] ?? []).filter((w) => !mayNot(w));
    for (const w of next) out.push({ kind: plan.over?.includes(w) ? "done" : "next", words: w, values: { [plan.field]: w }, ...(plan.over?.includes(w) ? { ends: true } : {}) });
    if (plan.end && next.length && !next.includes(plan.end)) out.push({ kind: "done", words: plan.end, values: { [plan.field]: plan.end }, ends: true });
  } else if (plan.done) out.push({ kind: "done", words: plan.word ?? "Done", values: { [plan.done]: plan.day ? `${day(0)}T${String(io.now.getHours()).padStart(2, "0")}:${String(io.now.getMinutes()).padStart(2, "0")}`.slice(0, plan.day) : true }, ends: true });
  const due = plan.due && r[plan.due];
  if (plan.due && typeof due === "string" && /^\d{4}-\d{2}-\d{2}/.test(due)) {
    // Somebody else's day is theirs to move.
    if (due.slice(0, 10) <= day(0) && (!plan.who || free || (me ? isMe(r[plan.who]) : !io.unsaid))) out.push({ kind: "later", words: "Tomorrow", values: { [plan.due]: `${day(1)}${due.slice(10)}` } });
  }
  return out.filter((a) => !io.skip?.includes(a.kind)).slice(0, io.most ?? 3);
}

/** How the buttons look: in the app's own page, and in the shadow roots of Mini's parts there. */
export const QUICK_CSS = [
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".mini-quick{position:relative;z-index:1;display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px}",
  ".mini-quick[hidden]{display:none}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".mini-quick button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:30px;min-height:30px;padding:0 11px 0 9px;border-radius:min(var(--r-control,10px),15px);background:color-mix(in srgb,var(--accent,currentColor) 9%,transparent);color:var(--accent-deep,var(--text,inherit));font-family:inherit;font-size:var(--fs-sm,calc(13px*var(--text-scale,1)));font-weight:550;line-height:1.2;white-space:nowrap;cursor:pointer}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".mini-quick button:is([data-small],[data-kind=later]){background:none;color:var(--muted,inherit)}",
  ".mini-quick button[data-small]{padding:0}",
  ".mini-quick button:hover{background:color-mix(in srgb,var(--accent,currentColor) 18%,transparent);color:var(--accent-deep,var(--text,inherit))}",
  ".mini-quick button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
  ".mini-quick svg{flex:none;width:15px;height:15px}",
  ".mini-quick button[data-small] svg{width:17px;height:17px}",
  "@media (pointer:coarse){.mini-quick button{min-width:44px;min-height:44px}}",
  "@media print{.mini-quick{display:none!important}}",
].join("");
/** The message with Undo, where the app has no `undoToast` of its own. */
// style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
const SAID_CSS = "[data-mini-quick-said]{position:fixed;inset-inline:16px;bottom:calc(24px + var(--mini-saves,0px));z-index:60;display:flex;align-items:center;gap:12px;width:fit-content;max-width:calc(100vw - 32px);margin-inline:auto;padding:10px 16px;border-radius:16px;background:var(--text,CanvasText);color:var(--page,Canvas);font:400 calc(14px*var(--text-scale,1))/1.4 var(--font,system-ui,sans-serif)}[data-mini-quick-said] button{all:unset;padding:4px;font-weight:600;text-decoration:underline;cursor:pointer}[data-mini-quick-said] button:focus-visible{outline:2px solid currentColor}";

export interface QuickPageIo {
  tables: TableSpec[];
  plans: QuickPlans;
  table(name: string): { get(id: string): AppRecord | null; update(id: string, values: Record<string, unknown>): AppRecord; restore(was: AppRecord, saved: AppRecord): unknown };
  title(t: TableSpec, r: Record<string, unknown>): string;
  /** The person's name while the records are shared, else "". */
  me(): string;
  shared(): boolean;
  can(table: string, id: string): boolean;
}
export interface QuickAsk {
  /** Where the app changes more with a change: gives the record as it was saved. */
  change?(id: string, values: Record<string, unknown>): AppRecord;
  skip?: readonly QuickKind[];
  most?: number;
  /** Every one in words, where there is room. */
  words?: boolean;
  /** Says what was done, with its Undo, in place of the message at the bottom. */
  said?(text: string, undo: (() => void) | null): void;
}

/** `mini.quick(table, record)`: the buttons, as one element for the end of a row or a card. Hidden while there is nothing to do. */
export function quickButtons(win: Window, io: QuickPageIo, acts: typeof quickActs, css: string, own: Record<string, string> | null = null) {
  const doc = win.document;
  /** Mini's own words in the app's language. */
  const put = (text: string, ...what: string[]) => (own?.[text] ?? text).replace(/\{(\d)\}/g, (_, i) => what[Number(i)] ?? "");
  /** Why a table did not keep something: the page's blocks say it in the app's language (words.ts). */
  const why = (message: string) => { const said = (win as unknown as { miniSaid?: (m: string) => string }).miniSaid; return own && typeof said === "function" ? said(message) : message; };
  const PATHS = { next: "M5 12h14M13 6l6 6-6 6", done: "M5 12.5l4.5 4.5L19 7.5", take: "M12 5v14M5 12h14", later: "M12 7.5V12l3 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17", no: "M7 7l10 10M17 7L7 17" };
  /** Pressed twice in one go: the second press would take the next step too. */
  const lately = new Map<string, number>();
  const say = (text: string, undo: (() => void) | null) => {
    const own = (win as unknown as { undoToast?: (text: string, undo?: () => void) => void }).undoToast;
    if (typeof own === "function") return own(text, undo ?? undefined);
    doc.querySelector("[data-mini-quick-said]")?.remove();
    const box = doc.createElement("div"), words = doc.createElement("span");
    box.setAttribute("data-mini-quick-said", "");
    box.setAttribute("role", "status");
    doc.body.append(box);
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => { timer = setTimeout(() => box.remove(), 8000); };
    // Said once it stands in the page, so that a screen reader hears it.
    setTimeout(() => {
      words.textContent = text;
      box.append(words);
      if (!undo) return;
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = put("Undo");
      b.addEventListener("click", () => { box.remove(); undo(); });
      box.append(b);
    }, 20);
    for (const type of ["pointerenter", "focusin"]) box.addEventListener(type, () => clearTimeout(timer));
    for (const type of ["pointerleave", "focusout"]) box.addEventListener(type, () => { clearTimeout(timer); wait(); });
    wait();
  };
  /** The pressed button is gone once the page has drawn itself again: whoever goes by keyboard stays at the same record. */
  const stay = (b: HTMLElement, id: string) => {
    const root = b.getRootNode() as Document | ShadowRoot;
    if (root.activeElement !== b) return;
    let moved = false, put: Element | null = b;
    const move = () => { moved = true; };
    const back = () => {
      // Shared records are drawn once more when the team has them.
      if (moved || put?.isConnected) return;
      const all = Array.from(root.querySelectorAll<HTMLElement>("button,[href],[tabindex]")).filter((x) => !(x as HTMLButtonElement).disabled);
      put = all.find((x) => x.parentElement?.className === "mini-quick" && x.getAttribute("data-of") === id)
        ?? all.find((x) => [`open ${id}`, id].includes(x.getAttribute("data-key") ?? "") || (x.getAttribute("data-k") ?? "").endsWith(`/${id}`)) ?? null;
      (put as HTMLElement | null)?.focus({ preventScroll: true });
    };
    // Heard from the next key on, not the one that pressed the button.
    setTimeout(() => {
      for (const type of ["keydown", "pointerdown"]) doc.addEventListener(type, move, { capture: true, once: true });
      back();
    }, 60);
    for (const ms of [400, 1200]) setTimeout(back, ms);
  };
  /** Two people took it in the same moment and the other was first: it is not "yours" then. */
  const taken = (table: ReturnType<QuickPageIo["table"]>, id: string, values: Record<string, unknown>, name: string, tell: NonNullable<QuickAsk["said"]>) => {
    const [who = "", me] = Object.entries(values)[0] ?? [];
    let over = false;
    for (const ms of [300, 700, 1300, 2500, 5000]) setTimeout(() => {
      if (over) return;
      const now = table.get(id)?.[who];
      if (now === me) return;
      over = true;
      // Empty again: they pressed Undo.
      if (now && typeof now === "string") tell(put("{0} already has {1}", now, name), null);
    }, ms);
  };
  const press = (t: TableSpec, id: string, act: QuickAct, o: QuickAsk) => {
    const key = `${t.name}/${id}`, now = Date.now();
    if (now - (lately.get(key) ?? 0) < 500) return;
    lately.set(key, now);
    const tell = o.said ?? say, table = io.table(t.name), was = table.get(id);
    if (!was) return;
    const full = io.title(t, was) || t.one, name = full.length > 60 ? `${full.slice(0, 59).trimEnd()}…` : full;
    try {
      const saved = o.change ? o.change(id, act.values) : table.update(id, act.values);
      tell(act.kind === "take" ? put("{0} is yours", name) : act.kind === "later" ? put("{0} moved to tomorrow", name) : `${name}: ${act.words}`, () => {
        if (!table.restore(was, saved)) tell(put("What somebody changed since stays"), null);
      });
      if (act.kind === "take") taken(table, id, act.values, name, tell);
    } catch (err) {
      // What is still to do first (steps.ts) stands in a window of its own.
      if ((err as { shown?: boolean } | null)?.shown) return;
      tell(err instanceof Error && err.message ? why(err.message) : put("That could not be saved. Try again."), null);
    }
  };
  return (t: TableSpec, r: AppRecord, o: QuickAsk = {}): HTMLElement => {
    const box = doc.createElement("span");
    box.className = "mini-quick";
    box.hidden = true;
    // In a language Mini has no words of there is nothing to understand a status by.
    if ((!own && /^(?!en\b)./i.test(doc.documentElement.lang)) || !io.plans[t.name] || !r?.id) return box;
    const found = acts(io.plans[t.name], r, { now: new Date(), me: io.me(), unsaid: io.shared(), ...(o.skip ? { skip: o.skip } : {}), ...(o.most ? { most: o.most } : {}) });
    if (!found.length || !io.can(t.name, r.id)) return box;
    if (!doc.querySelector("[data-mini-quick-style]")) {
      const style = doc.createElement("style");
      style.setAttribute("data-mini-quick-style", "");
      style.textContent = css;
      doc.head.append(style);
    }
    const title = io.title(t, r) || t.one, two = found.filter((a) => a.kind === "next" || a.kind === "done");
    found.forEach((a, i) => {
      const b = doc.createElement("button");
      b.type = "button";
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg"), path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
      // The second of a yes and a no.
      const no = a.ends && two.length > 1 && two[0]?.ends && a === two[1];
      for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
      path.setAttribute("d", PATHS[no ? "no" : a.kind]);
      svg.append(path);
      b.append(svg);
      const does = a.kind === "take" ? put("Take it") : a.kind === "later" ? put("Move to tomorrow") : a.words;
      if (i === 0 || o.words) b.append(a.kind === "take" || a.kind === "later" ? put(a.words) : a.words);
      else b.setAttribute("data-small", "");
      b.title = a.kind === "next" || a.kind === "done" ? put("Set to {0}", a.words) : does;
      b.setAttribute("aria-label", `${does}: ${title}`);
      b.setAttribute("data-key", `do ${a.kind} ${r.id}`);
      b.setAttribute("data-kind", a.kind);
      b.setAttribute("data-of", r.id);
      b.setAttribute("data-k", `do ${a.kind} ${t.name}/${r.id}`);
      b.addEventListener("click", (e) => {
        // The row or card under it opens the record.
        e.preventDefault();
        e.stopPropagation();
        stay(b, r.id);
        press(t, r.id, a, o);
      });
      box.append(b);
    });
    box.hidden = false;
    return box;
  };
}

/** What `recordBootSource` puts in the page: `(io) => quick`. `texts`: Mini's words in the app's language (quickTongue.ts `quickTexts`). */
export const quickSource = (texts: Record<string, string> | null = null): string => `(io)=>(${quickButtons.toString()})(window,io,${quickActs.toString()},${JSON.stringify(QUICK_CSS + SAID_CSS).replace(/</g, "\\u003c")}${texts ? `,${JSON.stringify(texts).replace(/</g, "\\u003c")}` : ""})`;
