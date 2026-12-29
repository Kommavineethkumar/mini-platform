// What people see of a meeting over the records an app shares (teamMeet.ts has the rules, docs/design/builder-app-meetings.md the
// why). Mini draws it over the app: the question what to go through, a bar at the foot of the page while it goes on, and what came
// of it. The bar never covers a window of the app's own that somebody works in, and never moves a person who is writing.
import { isArchived } from "@mini/types/archivedRecords";
import { listen, titleOf, whenOf, type TableWords } from "./teamBar";
import { homeIn } from "./joinedRecords";
import { COMMENT_CHARS, type TeamRecords } from "./teamRecords";
import { asJoined, isAt, isFirst, isRunning, leftOf, markedLater, MEET_LIMITS, meetingValue, movedTo, newMeeting, readMeeting, stepFrom, sumOf, sumText, type Meeting } from "./teamMeet";

export type MeetTeam = Pick<TeamRecords, "state" | "onState" | "meets" | "records" | "comments" | "decide" | "uncomment" | "me">;
export interface MeetApp {
  words?: TableWords; tables: readonly string[];
  /** Opens a record in the app. */
  open?(table: string, id: string): void;
  /** Something was decided about a record of this table, for the team's "What changed". */
  did?(table: string): void;
}
/** Which records a list of the app shows now: `el` stands on the page while it does. */
export interface Listing { table: string; ids: readonly string[]; el?: { isConnected: boolean; getClientRects(): { length: number } } | null }
export interface MeetView {
  /** What the line above the app offers: to start one, or to join the one that goes on. Null where this person cannot. */
  offer(): { label: string; run(): void } | null;
  /** The person has this record open in the app, or none any more. */
  showing(on: { table: string; id: string } | null, by: "page" | "sheet"): void;
  listing(l: Listing): void;
  /** The app's records are others now. */
  again(): void;
  close(): void;
}

/** After the records are here: a meeting that goes on is worth knowing of, and never worth waiting for. */
const LOOK_MS = 1200;
/** What the app does while it opens a record is not the person going somewhere else. */
const OPENING_MS = 1500;
/** Somebody who typed this short a while ago is still at it. */
const TYPED_MS = 15_000;
/** Who else is in the meeting is known by then: the lead who is not among them has left. */
const KNOWN_MS = 8000;
const EARLIER = 5;

const CSS = [
  ":host{all:initial;color-scheme:inherit}",
  "*{box-sizing:border-box}",
  ".dock,dialog{font:400 var(--fs-md,calc(14px*var(--text-scale,1)))/1.45 var(--font-ui,system-ui,-apple-system,\"Segoe UI\",sans-serif);color:var(--text,var(--ink,CanvasText))}",
  ".dock{position:fixed;inset-inline:0;bottom:max(12px,env(safe-area-inset-bottom));z-index:40;display:grid;gap:10px;width:min(46rem,calc(100vw - 24px));max-height:calc(100vh - 24px);margin-inline:auto;padding:12px 14px;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-2xl,16px);background:var(--card,var(--pop,Canvas));box-shadow:0 8px 32px rgb(0 0 0/.16)}",
  ".dock[hidden]{display:none}",
  ".line{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;min-width:0}",
  ".grow{flex:1 1 9rem;min-width:0}",
  ".who,.count,.note,.k{color:var(--muted,GrayText)}",
  ".who,.count,.note,.k,.name{font-size:var(--fs-sm,calc(12.5px*var(--text-scale,1)))}",
  ".name{font-weight:600;overflow-wrap:anywhere}",
  ".title{font-size:var(--fs-lg,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.35;overflow-wrap:anywhere}",
  ".said,.rows{margin:0;padding:0;list-style:none}",
  ".said{display:grid;gap:4px;max-height:7.5rem;overflow:auto}",
  ".said li{display:flex;align-items:baseline;gap:8px}",
  ".said li>span{flex:1;min-width:0;overflow-wrap:anywhere;white-space:pre-line}",
  ".rows{max-height:min(16rem,40vh);overflow:auto;overscroll-behavior:contain;border-block:1px solid var(--border,var(--hair,GrayText))}",
  ".rows button{display:flex;align-items:baseline;gap:10px;width:100%;min-height:34px;padding:6px 8px;border:0;border-radius:var(--r-md,8px);text-align:start;font-weight:400}",
  ".rows button>span:first-child{flex:1;min-width:0;overflow-wrap:anywhere}",
  ".rows button:hover{background:color-mix(in srgb,currentColor 7%,transparent)}",
  ".rows [aria-current]{font-weight:600}",
  "button{min-height:34px;padding:0 12px;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-lg,10px);background:transparent;color:inherit;font:inherit;font-weight:500;cursor:pointer}",
  "button:hover{border-color:var(--muted,GrayText)}",
  "button:disabled{opacity:.5;cursor:default}",
  "button.main{border-color:transparent;background:var(--accent,ButtonText);color:var(--on-accent,Canvas)}",
  "button.low{border-color:transparent;color:var(--muted,GrayText)}",
  "button.low:hover{color:inherit}",
  "button[aria-pressed=true]{border-color:var(--accent,Highlight);background:color-mix(in srgb,var(--accent,Highlight) 12%,transparent)}",
  "button.name-of{min-height:0;padding:0;border:0;border-radius:4px;text-align:start}",
  "button.name-of:hover{text-decoration:underline}",
  ":is(button,input,textarea,h2):focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
  "h2:focus{outline:none}",
  "textarea,input[type=text]{display:block;width:100%;min-height:36px;padding:7px 10px;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-lg,10px);background:var(--page,transparent);color:inherit;font:inherit;resize:none}",
  "textarea::placeholder{color:var(--muted,GrayText);opacity:1}",
  ".error{margin:0;color:var(--danger,inherit)}",
  ".error:empty{display:none}",
  ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
  "dialog{width:min(30rem,calc(100vw - 2rem));max-height:calc(100vh - 4rem);padding:0;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-2xl,16px);background:var(--card,var(--pop,Canvas))}",
  "dialog[open]{display:flex;flex-direction:column}",
  "dialog::backdrop{background:var(--scrim-modal,rgb(0 0 0/.35))}",
  "dialog>header,dialog>footer{padding:16px}",
  "dialog>header{padding-bottom:4px}",
  "dialog>footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}",
  "h2{margin:0;font-size:var(--fs-lg,calc(17px*var(--text-scale,1)));font-weight:600;line-height:1.35;overflow-wrap:anywhere}",
  "h3{margin:0 0 4px;font-size:var(--fs-sm,calc(12.5px*var(--text-scale,1)));font-weight:500;color:var(--muted,GrayText)}",
  ".body{flex:1 1 auto;min-height:0;overflow:auto;display:grid;gap:16px;padding:10px 16px}",
  ".body p{margin:0;overflow-wrap:anywhere}",
  ".body ul{margin:0;padding:0;list-style:none;display:grid;gap:8px}",
  ".body li{overflow-wrap:anywhere;white-space:pre-line}",
  "fieldset{min-width:0;margin:0;padding:0;border:0;display:grid;gap:2px}",
  "legend{padding:0 0 4px;font-size:var(--fs-sm,calc(12.5px*var(--text-scale,1)));color:var(--muted,GrayText)}",
  "label.pick{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:0 10px;align-items:baseline;padding:7px 0;cursor:pointer}",
  "label.pick input{width:16px;height:16px;margin:0;align-self:center;accent-color:var(--accent,auto)}",
  // On Linux the browser draws an empty one white, also in the dark.
  "label.pick input:not(:checked){appearance:none;border:1.5px solid var(--muted,GrayText);border-radius:4px;background:transparent}",
  "label.pick input[type=radio]:not(:checked){border-radius:50%}",
  "label.box{display:grid;gap:4px}",
  "@media (pointer:coarse){button:not(.name-of){min-height:44px}textarea,input[type=text]{min-height:44px;font-size:calc(16px*var(--text-scale,1))}label.pick{padding:12px 0}}",
  "@media (prefers-reduced-motion:no-preference){.dock{animation:up .18s ease-out}@keyframes up{from{transform:translateY(8px);opacity:0}}}",
].join("\n");
/** What stands at the foot of the app's page stays above the bar: its last lines, and a message with Undo. */
const PAGE_CSS = "html[data-mini-meeting] body::after{content:\"\";display:block;height:var(--mini-dock,0px)}html[data-mini-meeting] :is(.toast,body>[data-mini-saves]){translate:0 calc(-1*var(--mini-dock,0px))}";

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const listOf = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? "" : names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} others` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const firstOf = (name: string) => name.trim().split(/\s+/)[0] || "Someone";
const dayIn = (at: number) => new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });

export function mountMeetings(team: MeetTeam, doc: Document, app: MeetApp, changed: () => void = () => {}): MeetView {
  const win = doc.defaultView;
  const holder = doc.createElement("mini-meeting"), root = holder.attachShadow({ mode: "closed" }), style = doc.createElement("style"), dock = doc.createElement("section"), dialog = doc.createElement("dialog"), live = doc.createElement("div");
  style.textContent = CSS;
  dock.className = "dock"; dock.hidden = true;
  dock.setAttribute("role", "region"); dock.setAttribute("aria-label", "Meeting");
  live.className = "sr"; live.setAttribute("role", "status");
  dialog.setAttribute("aria-labelledby", "title");
  root.append(style, dock, live, dialog);
  const page = doc.createElement("style");
  page.textContent = PAGE_CSS;

  let all: Meeting[] = [], closed = false, looked = false, timer: ReturnType<typeof setTimeout> | undefined, known: ReturnType<typeof setTimeout> | undefined;
  /** The meeting this person is in, and which of them they said "Not now" to. */
  let mine: string | null = null;
  const later = new Set<string>();
  /** The record in the bar. It is where the meeting is, except while this person writes. */
  let pos = 0, away = false, held = false, openedAt = 0, arrived = false;
  /** Changes on their way, one after another: what the room says meanwhile is older than what this person did. */
  let sending = 0, chain: Promise<void> = Promise.resolve();
  /** Who led when they were last seen here. Who else is here comes a moment after this person joined. */
  let met = "", joined = 0;
  let error = "", busy = false, rows = false, typedAt = 0, drawn = "", box: HTMLTextAreaElement | null = null, back = "";
  const drafts = new Map<string, string>(), lists = new Map<unknown, Listing>();

  const me = () => team.me();
  const words = (table: string) => { const w = app.words?.[table], one = w?.one || "record"; return { one, many: w?.many || `${one}s` }; };
  const recordOf = (table: string, id: string) => team.records().find((r) => r.table === table && r.id === id)?.value;
  const there = (m: Meeting) => { const ids = new Set(team.records().flatMap((r) => (r.table === m.table ? [r.id] : []))); return (id: string) => ids.has(id); };
  const title = (table: string, id: string) => { const v = recordOf(table, id); return v ? cap(titleOf(table, v, app.words)) : `A ${words(table).one} somebody removed`; };
  /** With the records it goes through as they are now (`asJoined`). What somebody was writing about one that was joined into another goes along. */
  const asNow = (m: Meeting): Meeting => {
    const has = there(m);
    if (m.ids.every(has)) return m;
    const of = team.records().filter((r) => r.table === m.table), now = asJoined(m, (id) => (has(id) ? id : homeIn(of, id)?.id));
    m.ids.forEach((id, i) => {
      const said = drafts.get(id), to = now.ids[i] ?? id;
      if (said === undefined || to === id) return;
      drafts.delete(id);
      if (said.trim()) drafts.set(to, [drafts.get(to)?.trim() ?? "", said].filter(Boolean).join("\n").slice(0, COMMENT_CHARS));
    });
    return now;
  };
  const byId = (id: string | null) => { const m = all.find((x) => x.id === id); return m ? asNow(m) : null; };
  const current = () => byId(mine);
  const running = () => { const now = Date.now(), m = all.filter((x) => isRunning(x, now)).sort((a, b) => b.moved - a.moved)[0]; return m ? asNow(m) : null; };
  const on = () => { const s = team.state(); return s.using === "team" && s.talk && !s.opening && !s.removed; };
  const mayStart = () => on() && !team.state().readOnly && !team.state().offline && team.meets.may();
  const mayWrite = () => on() && !team.state().readOnly;
  const mayDecide = () => mayWrite() && !team.state().offline;
  /** Said at the foot of the page while somebody is in it. One that everybody left without ending is only in the line above the app. */
  const asks = (m: Meeting) => on() && !later.has(m.id) && (leads(m) || team.meets.there(m.id).length > 0);
  const leads = (m: Meeting) => m.lead.id === me().id;
  const plain = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
  const decisions = (m: Meeting, id?: string) => (id === undefined ? team.comments().filter((c) => c.table === m.table) : team.comments(m.table, id)).filter((c) => c.meet === m.id);

  // ---- what is said

  type Tag = "button" | "div" | "span" | "p" | "ul" | "li" | "h2" | "h3" | "header" | "footer" | "section";
  const el = <T extends Tag>(tag: T, text = "", cls = ""): HTMLElementTagNameMap[T] => { const e = doc.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  /** Only a press a person made counts: the app's own code is in this page too. */
  const button = (text: string, key: string, press: () => void, cls = "", off = false) => {
    const b = el("button", text, cls);
    b.type = "button"; b.disabled = off; b.setAttribute("data-key", key);
    listen.call(b, "click", (e) => { if (e.isTrusted && !b.disabled) press(); });
    return b;
  };

  async function read() {
    if (closed || !on()) { if (all.length) { all = []; settle(null); } return; }
    let got: Meeting[];
    try { got = (await team.meets.list()).flatMap((k) => readMeeting(k, app.tables) ?? []); } catch { return; }
    if (closed || !on()) return;
    const was = current();
    all = got;
    settle(was);
  }
  /** The room said something new: go where the meeting is, unless this person is busy. */
  function settle(was: Meeting | null) {
    const m = current();
    if (mine && !m) { leave(); return; }
    if (m && was && !sending && !m.ended) {
      if (m.at !== was.at || m.at !== pos) follow(m);
      if (was.lead.id !== m.lead.id) say(leads(m) ? "You lead now." : `${m.lead.name} leads now.`);
    }
    if (m?.ended && was && !was.ended) { rows = false; say(`${leads(m) ? "The" : `${m.lead.name} ended the`} meeting${leads(m) ? " has ended" : ""}.`); }
    draw();
    changed();
  }
  const focused = () => (doc.activeElement === holder ? root.activeElement : null);
  const say = (what: string) => { if (live.textContent !== what) live.textContent = what; };
  const typing = () => {
    if (box?.value.trim() || root.querySelector("dialog[open]") || doc.querySelector("dialog[data-mini-editor][open],mini-record[data-editing]")) return true;
    const a = doc.activeElement as (HTMLElement & { type?: string }) | null;
    if (!a || a === doc.body || a === holder || !(a.isContentEditable || /^(TEXTAREA|SELECT|INPUT)$/.test(a.tagName)) || /^(button|checkbox|radio|range|submit|reset)$/.test(a.type ?? "")) return false;
    return a.type !== "search" || Date.now() - typedAt < TYPED_MS;
  };
  function follow(m: Meeting) {
    if (typing()) { held = m.at !== pos; return; }
    pos = m.at; held = false;
    say(`${title(m.table, m.ids[pos] ?? "")}, ${pos + 1} of ${m.ids.length}`);
    if (!away) show(m);
  }
  function show(m: Meeting) {
    const id = m.ids[pos] ?? "";
    away = false; arrived = false; openedAt = Date.now();
    if (recordOf(m.table, id)) app.open?.(m.table, id);
  }
  /** One change to the meeting, after those before it. What somebody else did first stands: the person sees it and presses again. */
  function change(id: string, next: (m: Meeting) => Meeting | null): Promise<void> {
    sending++;
    const one = async () => {
      try {
        const from = all.find((m) => m.id === id), to = from && next(from);
        if (!from || !to) return;
        await team.meets.save(id, meetingValue(to), from.rev);
        const at = all.findIndex((m) => m.id === id), kept = (await team.meets.list()).find((k) => k.id === id), now = kept && readMeeting(kept, app.tables);
        if (at >= 0 && now) all[at] = now;
      } finally { sending--; }
    };
    const run = chain.then(one);
    chain = run.then(() => {}, () => {});
    return run.catch(async (e: unknown) => {
      const was = all.find((m) => m.id === id);
      await read();
      const now = all.find((m) => m.id === id);
      // Two people pressed at once: what the first one did is on screen now, and says enough.
      if (was && now && now.rev !== was.rev) { if (id === mine && !now.ended) follow(asNow(now)); draw(); return; }
      throw e;
    });
  }
  const attempt = async (what: () => Promise<unknown>, lock = true) => {
    if (busy) return;
    busy = lock; error = "";
    draw();
    try { await what(); } catch (e) { error = plain(e); }
    busy = false;
    draw();
  };

  // ---- what a person does

  function enter(m: Meeting, open = true) {
    clearTimeout(known);
    mine = m.id; met = ""; joined = Date.now(); known = setTimeout(() => { drawn = ""; draw(); }, KNOWN_MS + 50); pos = m.at; away = false; held = false; rows = false; error = "";
    later.delete(m.id);
    team.meets.be(m.id);
    say(`${m.name}. ${title(m.table, m.ids[pos] ?? "")}, ${pos + 1} of ${m.ids.length}`);
    if (open) show(m);
    draw();
    changed();
  }
  function leave() {
    if (mine) later.add(mine);
    mine = null; rows = false; error = ""; box = null; held = false;
    team.meets.be(null);
    draw();
    changed();
  }
  /** What stands in the box goes with the press that goes on: nobody loses what they wrote because they forgot a button. */
  async function keep(m: Meeting, id = m.ids[pos] ?? "") {
    const text = box?.value.trim() ?? "";
    if (!text) return;
    await team.decide(m.table, id, text, m.id);
    drafts.delete(id);
    if (box) box.value = "";
    app.did?.(m.table);
  }
  const go = (m: Meeting, to: number) => attempt(async () => {
    await keep(m);
    if (!leads(m)) { away = true; if (recordOf(m.table, m.ids[to] ?? "")) app.open?.(m.table, m.ids[to] ?? ""); return; }
    pos = to; held = false;
    show(m);
    say(`${title(m.table, m.ids[to] ?? "")}, ${to + 1} of ${m.ids.length}`);
    draw();
    await change(m.id, (x) => (leads(x) && !x.ended ? movedTo(x, to, Date.now()) : null));
  }, !!box?.value.trim());
  const end = (m: Meeting) => attempt(async () => {
    await keep(m);
    await change(m.id, (x) => ({ ...x, ended: Date.now(), moved: Date.now() }));
    const now = all.find((x) => x.id === m.id);
    if (now?.ended) { leave(); summary(now, true); }
  });
  /** From here: somebody who stayed at a record to write there takes the others back to it. */
  const lead = (m: Meeting) => attempt(async () => {
    const to = held ? pos : null;
    await change(m.id, (x) => ({ ...(to === null ? x : movedTo(x, to, Date.now())), lead: { id: me().id, name: me().name }, moved: Date.now() }));
    if (current()?.at === pos) held = false;
    const now = current();
    if (now && leads(now) && !held) { pos = now.at; show(now); }
  });

  // ---- the bar

  function draw() {
    if (closed) return;
    if (!holder.isConnected && (mine || all.length || dialog.open)) { doc.body.append(holder); doc.head.append(page); }
    const m = current(), run = m ?? running(), shown = !!m || (!!run && asks(run));
    const key = run && shown ? JSON.stringify([run, team.meets.there(run.id), !!m, pos, away, held, rows, error, busy, team.state().offline, team.state().readOnly, box?.value.trim() ? 1 : 0, team.comments().length, run.ids.map((id) => title(run.table, id))]) : "";
    if (key === drawn) return;
    drawn = key;
    const at = focused(), was = back || (at && dock.contains(at) ? at.getAttribute("data-key") ?? "" : "");
    const parts = !run || !shown ? [] : !m ? offered(run) : run.ended ? over(run) : going(run);
    const keptBox = box?.parentNode === dock && parts.includes(box) ? box : null;
    for (const c of [...dock.childNodes]) if (c !== keptBox) c.remove();
    if (keptBox) { const i = parts.indexOf(keptBox); keptBox.before(...parts.slice(0, i)); keptBox.after(...parts.slice(i + 1)); } else { dock.append(...parts); if (!parts.some((p) => p === box)) box = null; }
    dock.hidden = !parts.length;
    const html = doc.documentElement;
    // "in": Mini's own window of a record leaves the bar in reach (Builder's openRecord.ts).
    if (!parts.length) html.removeAttribute("data-mini-meeting");
    if (parts.length) { html.setAttribute("data-mini-meeting", m && !m.ended ? "in" : ""); html.style.setProperty("--mini-dock", `${Math.round(dock.getBoundingClientRect().height) + 24}px`); } else html.style.removeProperty("--mini-dock");
    if (was && focused()?.getAttribute("data-key") !== was) {
      const all_ = [...dock.querySelectorAll<HTMLElement>("[data-key]")].filter((b) => !(b as HTMLButtonElement).disabled);
      (all_.find((b) => b.getAttribute("data-key") === was) ?? (busy ? undefined : all_.find((b) => b.classList.contains("main")) ?? all_[0]))?.focus({ preventScroll: true });
      back = busy ? was : "";
    } else if (!busy) back = "";
  }
  const line = (...parts: (Node | null)[]) => { const l = el("div", "", "line"); l.append(...parts.filter((p): p is Node => !!p)); return l; };
  const problem = () => { const p = el("p", error, "error"); p.setAttribute("role", "alert"); return p; };

  function offered(m: Meeting): HTMLElement[] {
    const w = words(m.table), own = leads(m), text = el("div", "", "grow");
    text.append(el("div", own ? `${m.name} is still going on` : `${m.lead.name} is going through ${count(m.ids.length, w.one, w.many)}`, "name"), el("div", own ? `You lead it. It is at ${title(m.table, m.ids[m.at] ?? "")}, ${m.at + 1} of ${m.ids.length}.` : `${m.name}. Join to see the same ${w.one} as everyone, and what is decided.`, "who"));
    return [line(text, button("Not now", "not now", () => { later.add(m.id); draw(); changed(); }), button(own ? "Go on" : "Join", "join", () => enter(m), "main"))];
  }
  /** The box for what was decided about one record, with what stood in it before. */
  function writeAbout(m: Meeting, id: string) {
    if (box?.getAttribute("data-for") === id) return;
    const b = doc.createElement("textarea");
    b.rows = 1; b.maxLength = COMMENT_CHARS; b.value = drafts.get(id) ?? "";
    b.setAttribute("data-for", id); b.setAttribute("data-key", "box");
    b.setAttribute("aria-label", `What was decided about ${title(m.table, id)}`);
    b.placeholder = "What was decided?";
    listen.call(b, "input", () => { drafts.set(id, b.value); b.style.height = "auto"; b.style.height = `${Math.min(b.scrollHeight + 2, 140)}px`; draw(); });
    listen.call(b, "keydown", (e) => { const k = e as KeyboardEvent; if (!k.isTrusted || k.isComposing || k.key !== "Enter" || k.shiftKey) return; k.preventDefault(); if (b.value.trim()) void attempt(() => keep(m, id)); });
    box = b;
  }
  function over(m: Meeting): HTMLElement[] {
    const some = decisions(m).length, has = there(m), id = mayWrite() ? m.ids.find((x) => has(x) && drafts.get(x)?.trim()) : undefined, off = busy || team.state().offline;
    // Somebody was still writing when the meeting ended: their words stay until they save them or close this.
    if (id !== undefined) {
      writeAbout(m, id);
      return [line(el("div", `${m.name} has ended`, "name grow")), el("p", `What you wrote about ${title(m.table, id)} is not saved yet.`, "note"), ...(box ? [box] : []),
        line(el("span", "", "grow"), button("Leave it out", "drop", () => { drafts.delete(id); box = null; draw(); }, "low", busy), button("Save decision", "save", () => void attempt(() => keep(m, id)), "main", off)), problem()];
    }
    return [line(el("div", `${m.name} has ended`, "name grow"), button("Close", "close", leave), button(some ? "See what was decided" : "See what came of it", "sum", () => { leave(); summary(m); }, "main"))];
  }
  function going(m: Meeting): HTMLElement[] {
    const s = team.state(), own = leads(m), id = m.ids[pos] ?? "", has = there(m), is = has(id), w = words(m.table), off = busy || s.offline;
    const with_ = team.meets.there(m.id).filter((p) => p.id !== m.lead.id).map((p) => p.name), leadHere = own || team.meets.there(m.id).some((p) => p.id === m.lead.id) || (met !== m.lead.id && Date.now() - joined < KNOWN_MS);
    if (team.meets.there(m.id).some((p) => p.id === m.lead.id)) met = m.lead.id;
    const said = team.comments(m.table, id), now = said.filter((c) => c.meet === m.id), before = said.filter((c) => c.meet && c.meet !== m.id).at(-1);
    const people = el("span", own ? (with_.length ? `You lead. ${listOf(with_)} ${with_.length === 1 ? "is" : "are"} here.` : "You lead. Everyone who has this app open can join.") : `${firstOf(m.lead.name)} ${leadHere ? "leads" : "led, and left"}.${with_.length ? ` ${listOf(with_)} ${with_.length === 1 ? "is" : "are"} here too.` : ""}`, "who grow");
    const top = line(el("span", m.name, "name"), people, button(rows ? "Hide list" : `All ${m.ids.length}`, "rows", () => { rows = !rows; draw(); }, "low"),
      own ? button(box?.value.trim() ? "Save and end" : "End meeting", "end", () => void end(m), "low", off) : button("Leave", "leave", leave, "low"));
    const list = rows ? el("ul", "", "rows") : null;
    list?.setAttribute("aria-label", `The ${w.many} of this meeting`);
    m.ids.forEach((x, i) => {
      if (!list || !isFirst(m, i)) return;
      const li = el("li"), b = button("", `row ${i}`, () => { rows = false; void go(m, i); }, "", !has(x) || busy || (own && s.offline)), some = decisions(m, x).length, now = x === m.ids[m.at], put = isAt(m, i, m.later);
      b.append(el("span", title(m.table, x)), el("span", [now ? "Now" : "", some ? "Decided" : "", put ? "Next time" : "", !some && !put && !now && isAt(m, i, m.seen) ? "Talked about" : ""].filter(Boolean).join(" · "), "k"));
      if (now) b.setAttribute("aria-current", "true");
      li.append(b); list.append(li);
    });
    // Following, or not for now: what they do stays theirs, and one press brings them back.
    const else_ = held ? line(el("span", `${firstOf(m.lead.name)} moved on to ${title(m.table, m.ids[m.at] ?? "")}.`, "note grow"), button("Go there", "there", () => { void attempt(async () => { await keep(m); pos = m.at; held = false; show(m); }); }))
      : null;
    const prev = own ? stepFrom(m, pos, -1, has) : null, next = own ? stepFrom(m, pos, 1, has) : null, writes = !!box?.value.trim();
    const what = el("div", "", "grow"), name = is && app.open ? button(title(m.table, id), "title", () => show(m), "title name-of") : el("div", title(m.table, id), "title");
    what.append(name, el("div", `${pos + 1} of ${m.ids.length}`, "count"));
    const put = isAt(m, pos, m.later), mayMark = team.meets.may(m.id) && !s.offline && (own || !held);
    const mark = mayMark ? button("Next time", "later", () => void attempt(() => change(m.id, (x) => m.ids.reduce((y, o, i) => (o === id && (put || i === pos) ? markedLater(y, i, !put, Date.now()) : y), x)), false), "", busy) : null;
    mark?.setAttribute("aria-pressed", String(put));
    if (mark) mark.title = `Keep this ${w.one} for the next meeting`;
    const steps = own
      ? [mark, button("Back", "back", () => { if (prev !== null) void go(m, prev); }, "", off || prev === null), next === null ? button("End meeting", "finish", () => void end(m), "main", off) : button(writes ? "Save and go on" : "Next", "next", () => void go(m, next), "main", off)]
      : [mark, away && is ? button("Show it", "show", () => show(m)) : null, team.meets.may(m.id) && !s.offline ? button("Lead from here", "lead", () => void lead(m), leadHere ? "low" : "", busy) : null];
    const out: HTMLElement[] = [top, ...(list ? [list] : []), ...(else_ ? [else_] : []), line(what, ...steps)];
    if (own && next === null) top.querySelector("[data-key=end]")?.remove();
    if (before) out.push(el("p", `Decided ${whenOf(before.at, Date.now())}: ${before.text}`, "note"));
    if (before) (out.at(-1) as HTMLElement).style.margin = "0";
    if (now.length) {
      const ul = el("ul", "", "said");
      ul.setAttribute("aria-label", "Decided now");
      for (const c of now) {
        const li = el("li"), t = el("span");
        t.append(el("span", "Decided: ", "k"), c.text, el("span", ` · ${c.mine ? "You" : firstOf(c.by)}`, "k"));
        li.append(t);
        if (c.mine && !s.offline) { const b = button("Take back", `undo ${c.key}`, () => void attempt(() => team.uncomment(c.key), false), "low", busy); b.setAttribute("aria-label", `Take back: ${c.text.slice(0, 80)}`); li.append(b); }
        ul.append(li);
      }
      out.push(ul);
    }
    // What somebody was writing when the connection went stays in front of them, and so does the record it is about.
    if (is && (mayDecide() || (mayWrite() && drafts.get(id)?.trim()))) {
      writeAbout(m, id);
      if (box) out.push(box);
      if (writes && box?.value.trim()) out.push(line(el("span", `It stays with this ${w.one}, for everyone who can see it.`, "note grow"), button("Save decision", "save", () => void attempt(() => keep(m)), "", off)));
    } else box = null;
    if (s.offline) out.push(el("div", drafts.get(id)?.trim() ? "You are offline. What you wrote stays here, to save when you are connected." : "You are offline. The meeting goes on here when you are connected.", "note"));
    out.push(problem());
    return out;
  }

  // ---- the two windows

  function open(head: string, body: HTMLElement[], foot: HTMLElement[], first?: HTMLElement) {
    if (!holder.isConnected) { doc.body.append(holder); doc.head.append(page); }
    const h = el("header"), t = el("h2", head), b = el("div", "", "body"), f = el("footer");
    t.id = "title"; t.tabIndex = -1;
    h.append(t); b.append(...body); f.append(...foot);
    dialog.replaceChildren(h, b, f);
    if (!dialog.open) dialog.showModal();
    (first ?? t).focus();
  }
  const close = () => { told = null; if (dialog.open) dialog.close(); dialog.replaceChildren(); drawn = ""; draw(); };
  listen.call(dialog, "cancel", (e) => { e.preventDefault(); close(); });
  // The app's own shortcuts are for its page, not for what is typed and pressed in here.
  for (const type of ["keydown", "keyup", "keypress", "input", "change", "submit", "click", "pointerdown", "mousedown", "paste"]) for (const x of [dock, dialog]) x.addEventListener(type, (e) => e.stopPropagation());

  interface Choice { key: string; label: string; ids: string[]; table: string; many: number }
  /** What there is to go through: what is on screen, what was left the last time, and all there is. */
  function picks(): Choice[] {
    const records = team.records(), out: Choice[] = [];
    const add = (key: string, label: string, table: string, ids: readonly string[]) => { if (ids.length) out.push({ key, label, table, many: ids.length, ids: ids.slice(0, MEET_LIMITS.records) }); };
    const seenTables = new Map<string, string[]>();
    for (const table of app.tables) seenTables.set(table, records.filter((r) => r.table === table && !isArchived(r.value)).sort((a, b) => Number(a.value.createdAt ?? 0) - Number(b.value.createdAt ?? 0)).map((r) => r.id));
    for (const l of lists.values()) {
      const have = new Set(seenTables.get(l.table) ?? []), ids = l.ids.filter((id) => have.has(id));
      if (l.el && !(l.el.isConnected && l.el.getClientRects().length)) continue;
      if (ids.length < have.size) add(`shown ${out.length}`, `The ${words(l.table).many} on the list now`, l.table, ids);
      else seenTables.set(l.table, ids);
    }
    for (const table of app.tables) {
      const last = all.filter((m) => m.table === table && !isRunning(m, Date.now())).sort((a, b) => b.began - a.began)[0], have = new Set(seenTables.get(table) ?? []);
      if (last) add(`left ${table}`, `Left from ${last.name}`, table, leftOf(asNow(last)).filter((id) => have.has(id)));
    }
    for (const [table, ids] of seenTables) add(`all ${table}`, `All ${words(table).many}`, table, ids);
    return out.slice(0, 8);
  }
  function ask() {
    const from = picks(), first = from[0];
    if (!first) return;
    let picked = first, named = false;
    const field = doc.createElement("input"), called = (p: Choice) => `${cap(words(p.table).many)}, ${dayIn(Date.now())}`;
    field.type = "text"; field.maxLength = MEET_LIMITS.name; field.value = called(first);
    listen.call(field, "input", () => { named = true; });
    const set = doc.createElement("fieldset"), legend = doc.createElement("legend"), start = button("Start", "start", () => void begin(), "main"), bad = el("p", "", "error"), most = el("p", "", "note");
    bad.setAttribute("role", "alert");
    legend.textContent = "What to go through, one at a time";
    set.append(legend);
    const tell = () => { most.textContent = picked.many > MEET_LIMITS.records ? `A meeting takes the first ${MEET_LIMITS.records}.` : ""; most.hidden = !most.textContent; };
    for (const p of from) {
      const label = doc.createElement("label"), radio = doc.createElement("input");
      label.className = "pick";
      radio.type = "radio"; radio.name = "what"; radio.checked = p === picked;
      listen.call(radio, "change", () => { picked = p; if (!named) field.value = called(p); tell(); });
      label.append(radio, el("span", p.label), el("span", p.many.toLocaleString(), "k"));
      set.append(label);
    }
    tell();
    const name = doc.createElement("label");
    name.className = "box";
    name.append(el("span", "Name", "k"), field);
    const begin = async () => {
      if (start.disabled) return;
      start.disabled = true; bad.textContent = "";
      const m = newMeeting({ name: field.value, table: picked.table, ids: picked.ids, me: me(), now: Date.now() });
      try {
        // Room for this one: the oldest go, and what was decided in them stays on the records.
        const old = all.filter((x) => !isRunning(x, Date.now()) && team.meets.may(x.id)).sort((a, b) => a.began - b.began);
        if (all.length >= MEET_LIMITS.kept - 1 && old[0]) await team.meets.remove(old[0].id, old[0].rev);
        await team.meets.save(m.id, meetingValue(m), 0);
        await read();
        const made = byId(m.id);
        close();
        if (made) enter(made);
      } catch (e) { bad.textContent = plain(e); start.disabled = false; }
    };
    listen.call(field, "keydown", (e) => { const k = e as KeyboardEvent; if (k.isTrusted && !k.isComposing && k.key === "Enter") { k.preventDefault(); void begin(); } });
    const earlier = all.filter((m) => !isRunning(m, Date.now())).sort((a, b) => b.began - a.began).slice(0, EARLIER), before: HTMLElement[] = [];
    if (earlier.length) {
      const s = el("section"), ul = el("ul", "", "rows");
      for (const m of earlier) { const li = el("li"), b = button("", `earlier ${m.id}`, () => summary(m)), n = decisions(m).length; b.append(el("span", m.name), el("span", n ? count(n, "decision", "decisions") : "", "k")); li.append(b); ul.append(li); }
      s.append(el("h3", "Earlier meetings"), ul);
      before.push(s);
    }
    open("Go through records together", [el("p", `You go from one to the next, and everyone who joins sees the same one. What you decide stays on the record.`), set, most, name, bad, ...before], [button("Cancel", "cancel", close), start], set.querySelector("input") ?? undefined);
  }
  /** The meeting whose summary is open, and how many decisions it showed: one saved a moment later still gets in. */
  let told: { m: Meeting; ended: boolean; many: number } | null = null;
  const retell = () => {
    if (!told || !dialog.open || decisions(told.m).length === told.many) return;
    const was = focused()?.getAttribute("data-key");
    summary(told.m, told.ended);
    if (was) [...dialog.querySelectorAll<HTMLElement>("[data-key]")].find((b) => b.getAttribute("data-key") === was)?.focus();
  };
  function summary(of: Meeting, ended = false) {
    const m = asNow(all.find((x) => x.id === of.id) ?? of);
    told = { m, ended, many: decisions(m).length };
    const has = there(m), sum = sumOf(m, decisions(m).map((c) => ({ id: c.id, text: c.text, by: c.by })), has), name = (id: string) => title(m.table, id), body: HTMLElement[] = [];
    body.push(el("p", `${dayIn(m.began)}, led by ${m.lead.name}. ${m.seen.length} of ${count(m.ids.length, words(m.table).one, words(m.table).many)} gone through.`, "note"));
    const part = (head: string, items: HTMLElement[]) => { if (!items.length) return; const s = el("section"), ul = el("ul"); ul.append(...items); s.append(el("h3", head), ul); body.push(s); };
    const link = (id: string) => (app.open ? button(name(id), `open ${id}`, () => { close(); app.open?.(m.table, id); }, "name-of") : el("span", name(id)));
    part("Decided", sum.decided.map((d) => { const li = el("li"); li.append(link(d.id)); for (const s of d.said) { const p = el("p", s.text); p.append(el("span", ` · ${s.by}`, "k")); li.append(p); } return li; }));
    const plainList = (ids: string[]) => ids.map((id) => { const li = el("li"); li.append(link(id)); return li; });
    part("For next time", plainList([...sum.later, ...sum.missed]));
    part("Talked about, nothing decided", plainList(sum.none));
    if (!sum.decided.length && !sum.later.length && !sum.missed.length && !sum.none.length) body.push(el("p", "These records are not here any more."));
    const copied = button("Copy", "copy", () => {
      const clip = win?.navigator.clipboard;
      void Promise.resolve(clip?.writeText(sumText(m, sum, name, new Date(m.began).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })))).then(() => { if (!clip) throw new Error(); copied.textContent = "Copied"; say("Copied"); }).catch(() => { copied.textContent = "Could not copy"; });
    });
    const again = ended && team.meets.may(m.id) ? button("Go on with it", "again", () => { close(); void attempt(async () => { await change(m.id, ({ ended: _e, ...x }) => ({ ...x, moved: Date.now() })); const now = byId(m.id); if (now && !now.ended) enter(now); }); }, "low") : null;
    open(m.name, body, [...(again ? [again] : []), copied, button("Done", "done", close, "main")]);
  }

  // ---- what comes from outside

  const look = () => { if (closed || looked || !on()) return; looked = true; timer = setTimeout(() => void read(), LOOK_MS); };
  const offs = [team.meets.onChange(() => { if (looked) void read(); }), team.onState(() => {
    if (!on()) { looked = false; clearTimeout(timer); if (all.length || mine) { all = []; if (mine) leave(); else draw(); } return; }
    look(); draw(); retell();
  })];
  const typed = (e: Event) => { if (e.isTrusted) typedAt = Date.now(); };
  listen.call(doc, "input", typed, true);
  look();
  const offer = () => {
    const m = running();
    if (m) return m.id === mine || asks(m) ? null : { label: leads(m) ? "Go on with the meeting" : "Join the meeting", run: () => enter(m) };
    return mayStart() && team.records().length > 1 ? { label: "Start a meeting", run: () => { void read().finally(ask); } } : null;
  };
  /** The first records of an app make a meeting possible, and the last one that goes ends that. */
  let offers = "";
  const again = () => { const now = offer()?.label ?? ""; if (now !== offers) { offers = now; changed(); } };
  return {
    offer,
    showing(x) {
      const m = current();
      if (!m || m.ended) return;
      const same = !!x && x.table === m.table && x.id === m.ids[pos];
      if (same) { arrived = true; if (away) { away = false; draw(); } return; }
      if ((!arrived && Date.now() - openedAt < OPENING_MS) || away || leads(m)) return;
      away = true; draw();
    },
    listing(l) { lists.set(l.el ?? l.table, l); again(); },
    again,
    close() { closed = true; clearTimeout(timer); clearTimeout(known); for (const off of offs) off(); team.meets.be(null); holder.remove(); page.remove(); doc.documentElement.removeAttribute("data-mini-meeting"); },
  };
}
