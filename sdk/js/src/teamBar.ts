// The one line in an app that shares records: who can see them, and the way to change that (docs/design/builder-team-data.md).
// Mini draws it, not the app, so every app says it the same way and no app can leave it out. Nothing is drawn where there is
// nothing to share with. The app may say where it goes with an element marked `data-mini-team`; otherwise it is the first
// thing on the page. Plain DOM: this runs inside a page that has no framework.
import { sameData } from "./protocol";
import type { TeamChange, TeamRecords, TeamState } from "./teamRecords";

type Panel = "none" | "share" | "manage" | "stop" | "news";
interface Choice { label: string; run?: () => Promise<void>; go?: Panel; primary?: true; danger?: true; /** What is open stays open after it. */ stay?: true }
export interface BarView { icon: "mine" | "team"; text: string; more?: string; choices: Choice[]; /** What teammates changed, newest first, and how many more a press shows. */ rows?: NewsRow[]; rest?: number; /** The line at rest: it asks nothing, so it is drawn as a line also with more than one button. */ quiet?: true }
export interface NewsRow { /** Which change it is, also when it is drawn again. */ key: string; text: string; when: string; /** What it is now, field by field: "Status: Done". */ more?: string; open?: () => void; /** What can be done about it, beside it. */ act?: { label: string; about: string; run: () => Promise<void> } }
/** What the app calls the records of a table: one of them in words, the field that names a record, and its fields with their kinds. */
export type TableWords = Record<string, { one: string; title: string; fields?: readonly { name: string; type: string }[] }>;
/** What the line knows of the app it is in: its words, and how to open one of its records. */
export interface BarApp { words?: TableWords; open?(table: string, id: string): void; /** Opens the place where a change to the app is suggested to whoever made it. */ suggest?(): Promise<void> }

/** The most changes that are written out at first, and how many more one press adds. */
const ROWS = 8, MORE_ROWS = 25;
/** The most fields of one change that are written out. */
const FIELDS = 2;

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". */
export function namesOf(names: readonly string[]): string {
  if (names.length < 3) return names.join(" and ");
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}
/** Today a time is enough; before that it is a day. */
const whenOf = (at: number, now: number): string => {
  const d = new Date(at);
  return d.toDateString() === new Date(now).toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
};
/** "dueDate" as a person reads it: "Due date". */
const fieldName = (name: string): string => { const w = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };
const short = (text: string, most: number): string => { const t = text.replace(/[\p{Cc}\s]+/gu, " ").trim(); return t.length > most ? `${t.slice(0, most - 1)}…` : t; };
/** A field's value in a few words, or "" where only its name says something: a file, long text, a record of another table. */
function fieldValue(v: unknown, type: string): string {
  if (v === "" || v === null || v === undefined) return "empty";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return Number.isFinite(v) ? v.toLocaleString() : "";
  if (typeof v !== "string" || type === "long" || type === "link" || type === "file") return "";
  if (type === "date" || type === "datetime") {
    // A day is that day everywhere, not a moment that can fall on the day before.
    const d = new Date(type === "date" && /^\d{4}-\d\d-\d\d$/.test(v) ? `${v}T00:00` : v);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString([], { day: "numeric", month: "short", year: "numeric", ...(type === "datetime" ? { hour: "numeric", minute: "2-digit" } : {}) });
  }
  return short(v, 40);
}
const plainName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().toLowerCase() : "");
/**
 * The fields where someone else has just put this person's name (`mini.people` gives an app the names for that): a task's owner, a
 * shift's list of people. Not the field that names the record: a contact called Kim is not work for Kim.
 */
function fieldsNaming(c: TeamChange, w: TableWords[string] | undefined, me: string): string[] {
  const name = plainName(me);
  if (!name || c.gone || c.back || !w?.fields || !(c.was || c.added)) return [];
  const has = (v: unknown) => (Array.isArray(v) ? v.some((x) => plainName(x) === name) : plainName(v) === name);
  return w.fields.filter((f) => f.name !== w.title && has(c.value[f.name]) && !has(c.was?.[f.name])).map((f) => f.name);
}
/** Whether a change gave this person something, by name. */
export const namesMe = (c: TeamChange, words: TableWords | undefined, me: string): boolean => fieldsNaming(c, words?.[c.table], me).length > 0;
/** The fields that are not what they were, as they are now: "Status: Done, Due date: 4 Jan 2027". Up to `FIELDS` of them, one's own name first. */
function fieldsOf(c: TeamChange, w: TableWords[string] | undefined, me: string): string {
  const { was } = c, mine = fieldsNaming(c, w, me);
  if (!w?.fields || c.gone || c.back || !(was || mine.length)) return "";
  const own = w.fields.filter((f) => mine.includes(f.name));
  // Of a new record everything is new: only where one's name stands is worth a line.
  const other = c.added || !was ? own : [...own, ...w.fields.filter((f) => !mine.includes(f.name) && !sameData(was[f.name] ?? null, c.value[f.name] ?? null))];
  const said = other.slice(0, FIELDS).map((f) => { const x = c.value[f.name], you = Array.isArray(x) ? "you too" : "you", v = mine.includes(f.name) ? you : fieldValue(x, f.type); return v ? `${fieldName(f.name)}: ${v}` : fieldName(f.name); });
  return said.join(", ") + (other.length > FIELDS ? ` and ${other.length - FIELDS} more` : "");
}
/** One change in words: "Asha added Acme". A record with no name of its own is called what the app calls one. */
export function newsRow(c: TeamChange, words: TableWords | undefined, now: number, me = ""): NewsRow {
  const w = words?.[c.table], v = w ? c.value[w.title] : undefined;
  const one = w?.one || "record", title = short(typeof v === "string" ? v : typeof v === "number" ? String(v) : "", 60) || `${/^[aeiou]/i.test(one) ? "an" : "a"} ${one}`;
  const more = fieldsOf(c, w, me);
  const also = c.also ?? [], who = c.by || "Someone";
  const text = c.gone ? `${who} removed ${title}` : c.back ? `${who} put back ${title}` : c.added ? `${who} added ${title}${also.length ? `, ${namesOf(also)} changed it` : ""}` : `${namesOf([who, ...also])} changed ${title}`;
  return { key: `${c.table}/${c.id}`, text, when: whenOf(c.at, now), ...(more ? { more } : {}) };
}

/** What the line says and offers, as plain data. */
export function barView(s: TeamState, panel: Panel, mine: number, team: Pick<TeamRecords, "share" | "join" | "leave" | "stop" | "me" | "dismiss" | "resend" | "letGo" | "deleteKept" | "news" | "readNews" | "putBack">, app: BarApp = {}, now = Date.now(), most = ROWS): BarView | null {
  const cancel: Choice = { label: "Cancel", go: "none" };
  const lost: Choice[] = s.unsent ? [{ label: "Send again", primary: true, run: () => team.resend() }, { label: "Let them go", danger: true, run: () => team.letGo() }] : [];
  if (s.notice && lost.length) return { icon: s.using, text: s.notice, choices: [...lost, { label: "Later", run: async () => team.dismiss() }] };
  if (s.notice) return { icon: s.using, text: s.notice, choices: [{ label: "Got it", run: async () => team.dismiss() }] };
  if (s.removed) return { icon: "mine", text: `You can no longer see the records shared in ${s.workspace}.`, more: "You are using your own records on this device.", choices: [] };
  if (!s.available) return null;
  if (s.using === "team") {
    if (panel === "news" && s.news) {
      // What has one's own name in it stands first; the rest stays newest first.
      const { open } = app, me = team.me().name, news = team.news(), yours = news.filter((c) => namesMe(c, app.words, me));
      const all = [...yours, ...news.filter((c) => !yours.includes(c))];
      return {
        icon: "team", text: "New since you were last here",
        rows: all.slice(0, most).map((c) => {
          const row = newsRow(c, app.words, now, me);
          if (!c.gone) return open ? { ...row, open: () => open(c.table, c.id) } : row;
          // Removed for everyone, so it comes back for everyone: only for someone who may change the records, while the Portal answers.
          return s.readOnly || s.offline ? row : { ...row, act: { label: "Put it back", about: row.text, run: () => team.putBack(c.table, c.id) } };
        }),
        ...(all.length > most ? { rest: Math.min(all.length - most, MORE_ROWS) } : {}),
        choices: [{ label: "Got it", primary: true, run: () => team.readNews() }, { label: "Close", go: "none" }],
      };
    }
    if (panel === "stop") return {
      icon: "team", text: "Stop sharing for everyone?",
      more: `Everyone goes back to their own records. The shared ones are kept for ${s.workspace}, out of sight, until someone shares again${s.canDelete ? "" : " or an admin deletes them"}.`,
      choices: [
        { label: "Stop sharing", primary: true, run: () => team.stop({}) },
        { label: "Stop and keep a copy for me", run: () => team.stop({ keepCopy: true }) },
        ...(s.canDelete ? [{ label: "Stop and delete them", danger: true as const, run: () => team.stop({ remove: true }) }] : []),
        cancel,
      ],
    };
    if (panel === "manage") return {
      icon: "team", text: `Everyone in ${s.workspace} can see these records.`,
      more: `${s.sharedBy ? `${s.sharedBy} shared them. ` : ""}Guests and viewers can look but not change them. Everyone here can see your name when you have the app open or change something.`,
      choices: [
        ...(app.suggest && !s.readOnly && !s.offline ? [{ label: "Suggest a change to this app…", run: app.suggest }] : []),
        { label: "Use only my own records", run: () => team.leave() },
        ...(s.canStop ? [{ label: "Stop sharing for everyone", go: "stop" as const }] : []),
        cancel,
      ],
    };
    const peers = s.here.length ? `${namesOf(s.here)} ${s.here.length === 1 ? "has" : "have"} it open too.` : "";
    const named = s.news ? team.news().filter((c) => namesMe(c, app.words, team.me().name)).length : 0;
    const tail = s.opening ? "Opening the records…" : s.unsent ? `${n(s.unsent, "change")} ${s.unsent === 1 ? "is" : "are"} waiting on this device.` : s.offline ? "You are offline. Changes are sent when you are back." : s.readOnly ? "You can look but not change them." : peers || undefined;
    return { icon: "team", text: `Shared with ${s.workspace}`, ...(s.unsent ? {} : { quiet: true as const }), ...(tail ? { more: tail } : {}), choices: [...(s.offline ? [] : lost), ...(s.news ? [{ label: n(s.news, "new change") + (named ? `, ${s.news > 1 ? `${named} ` : ""}with your name` : ""), go: "news" as const }] : []), { label: "Manage", go: "manage" }] };
  }
  if (s.shared && s.undecided) return {
    icon: "team", text: `${s.sharedBy ?? "Someone"} shares this app's records with ${s.workspace}.`,
    more: mine ? `Your own ${n(mine, "record")} stay${mine === 1 ? "s" : ""} on this device, and only you can see ${mine === 1 ? "it" : "them"}.` : "What you add there, everyone in the workspace can see, with your name.",
    choices: [{ label: "Open the shared records", primary: true, run: () => team.join() }, { label: "Keep using mine", run: () => team.leave() }],
  };
  if (panel === "share" && s.canShare) return {
    icon: "team", text: `Share this app's records with ${s.workspace}?`,
    more: `Everyone in the workspace can see and change them. Guests and viewers can only look.${s.kept ? " Records shared before come back too." : ""}`,
    choices: [
      ...(mine ? [{ label: `Share with my ${n(mine, "record")}`, primary: true as const, run: () => team.share({ copy: true }) }, { label: "Share without them", run: () => team.share({ copy: false }) }]
        : [{ label: `Share with ${s.workspace}`, primary: true as const, run: () => team.share({ copy: false }) }]),
      ...(s.kept && s.canDelete ? [{ label: "Delete the ones shared before", danger: true as const, run: () => team.deleteKept() }] : []),
      cancel,
    ],
  };
  if (s.shared) return { icon: "mine", text: "Only you can see these records", choices: [{ label: "Open the shared records", run: () => team.join() }] };
  return s.canShare && !s.offline ? { icon: "mine", text: "Only you can see these records", choices: [{ label: "Share", go: "share" }] } : null;
}

const CSS = [
  "[data-mini-team-bar]{display:block;font:400 13px/1.45 var(--font-ui,system-ui,-apple-system,\"Segoe UI\",sans-serif);color:var(--muted,#71717a)}",
  "body>[data-mini-team-bar]{padding:10px 16px 0}",
  "[data-mini-team-bar] .mt-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}",
  "[data-mini-team-bar] svg{flex:none;width:16px;height:16px}",
  "[data-mini-team-bar] .mt-text{color:var(--text,inherit)}",
  "[data-mini-team-bar] .mt-more{flex:1 1 220px;min-width:0}",
  "[data-mini-team-bar][data-open]{padding:12px 14px;border:1px solid var(--border,#e4e4e7);border-radius:12px;background:var(--card,transparent)}",
  "body>[data-mini-team-bar][data-open]{margin:12px 16px 0;padding:12px 14px}",
  "[data-mini-team-bar][data-open] .mt-text{font-weight:600}",
  "[data-mini-team-bar][data-open] .mt-more{flex-basis:100%}",
  "[data-mini-team-bar][data-open] .mt-do{flex-basis:100%;margin-top:6px}",
  "[data-mini-team-bar] .mt-do{display:flex;flex-wrap:wrap;gap:8px}",
  "[data-mini-team-bar] button{min-height:28px;padding:0 10px;border:1px solid var(--border,#e4e4e7);border-radius:8px;background:transparent;color:var(--text,inherit);font:inherit;font-weight:500;cursor:pointer}",
  "[data-mini-team-bar] button:hover{border-color:var(--muted,#71717a)}",
  "[data-mini-team-bar] button:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}",
  "[data-mini-team-bar] button:disabled{opacity:.55;cursor:default}",
  "[data-mini-team-bar] button[data-primary]{border-color:var(--accent,currentColor);background:var(--accent,transparent);color:var(--on-accent,inherit)}",
  "[data-mini-team-bar] button[data-danger]{color:var(--danger,inherit)}",
  "[data-mini-team-bar] ul{flex-basis:100%;margin:4px 0 0;padding:0;list-style:none}",
  "[data-mini-team-bar] li{display:flex;align-items:baseline;gap:12px;padding:4px 0}",
  "[data-mini-team-bar] li>:first-child{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;color:var(--text,inherit);text-align:start}",
  "[data-mini-team-bar] li .mt-what>*{display:block;text-align:start}",
  "[data-mini-team-bar] .mt-act{flex:none}",
  "[data-mini-team-bar] li .mt-field{color:var(--muted,#71717a)}",
  "[data-mini-team-bar] li button:not(.mt-act){min-height:0;padding:0;border:0;border-radius:4px;font-weight:400}",
  "[data-mini-team-bar] li button:not(.mt-act):hover{text-decoration:underline}",
  "[data-mini-team-bar] .mt-when{flex:none;font-variant-numeric:tabular-nums}",
  "[data-mini-team-bar] .mt-error{flex-basis:100%;margin:4px 0 0;color:var(--danger,inherit)}",
  "@media (pointer:coarse){[data-mini-team-bar] button{min-height:44px}[data-mini-team-bar] li{padding:0}[data-mini-team-bar] li button:not(.mt-act){min-height:44px}}",
].join("\n");

/**
 * Taken before the app's code runs, so an app that replaces it does not get what is listening here. This keeps an app from
 * sharing by a slip or a simple trick. It is no wall: code in the same page that sets out to get round it can.
 */
const listen = typeof EventTarget === "undefined" ? (null as never) : EventTarget.prototype.addEventListener;

const PATHS = {
  mine: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z",
  team: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.2a6.5 6.5 0 0 1 3.5 5.8",
};

/**
 * Draws the line and keeps it in the page while the app redraws around it. Returns what takes it away again. `onAsk` calls back
 * when the person asked for the Share question somewhere else: it opens once there is something to share, and nothing is shared
 * before a press on it.
 */
export function mountTeamBar(team: TeamRecords, doc: Document, onAsk?: (cb: () => void) => void, app: BarApp = {}): () => void {
  const SVG = "http://www.w3.org/2000/svg";
  const bar = doc.createElement("section");
  bar.setAttribute("data-mini-team-bar", "");
  bar.setAttribute("aria-label", "Who can see these records");
  const style = doc.createElement("style");
  style.textContent = CSS;
  doc.head.append(style);
  let panel: Panel = "none", most = ROWS, mine = 0, busy = false, error = "", gone = false, focusNext = false, asked = false;

  const place = () => {
    if (gone) return;
    const spot = doc.querySelector("[data-mini-team]") ?? doc.querySelector(".page") ?? doc.body;
    if (spot && bar.parentNode !== spot) spot.prepend(bar);
  };
  const run = async (c: Choice) => {
    if (busy) return;
    focusNext = true;
    error = "";
    // What is offered next names how many records there are now, not when the app opened.
    if (c.go !== undefined) { panel = c.go; most = ROWS; await count(); draw(); return; }
    busy = true; draw();
    // What else is new stays on screen after one of it was put back.
    try { await c.run?.(); if (!c.stay) panel = "none"; }
    catch (e) { error = e instanceof Error && e.message ? e.message : "That did not work. Try again."; }
    busy = false;
    await count();
    draw();
  };
  const count = async () => { try { mine = await team.countMine(); } catch { mine = 0; } };
  function draw() {
    if (gone) return;
    const s = team.state();
    if (asked && s.available) {
      asked = false;
      if (s.canShare && !s.shared && s.using === "mine") { panel = "share"; focusNext = true; }
    }
    const v = barView(s, panel, mine, team, app, Date.now(), most);
    const on = doc.activeElement, hadFocus = !!on && bar.contains(on), held = hadFocus ? on.getAttribute("data-key") : null;
    bar.replaceChildren();
    bar.hidden = !v;
    if (!v) { panel = "none"; return; }
    // Read, here or in another window of the app: the list does not open by itself when something else is new.
    if (panel === "news" && !v.rows) panel = "none";
    place();
    bar.toggleAttribute("data-open", v.choices.length > 1 && !v.quiet);
    const row = doc.createElement("div");
    row.className = "mt-row";
    const svg = doc.createElementNS(SVG, "svg"), path = doc.createElementNS(SVG, "path");
    for (const [k, val] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, val);
    path.setAttribute("d", PATHS[v.icon]);
    svg.append(path);
    const text = doc.createElement("span");
    text.className = "mt-text";
    text.setAttribute("role", "status");
    text.textContent = v.text;
    row.append(svg, text);
    if (v.more) { const m = doc.createElement("span"); m.className = "mt-more"; m.textContent = v.more; row.append(m); }
    if (v.rows) {
      const list = doc.createElement("ul");
      for (const r of v.rows) {
        const li = doc.createElement("li"), box = doc.createElement("div"), what = doc.createElement(r.open ? "button" : "span"), when = doc.createElement("span");
        box.className = "mt-what";
        what.textContent = r.text;
        box.append(what);
        if (r.more) { const m = doc.createElement("span"); m.className = "mt-field"; m.textContent = r.more; box.append(m); }
        when.className = "mt-when";
        when.textContent = r.when;
        if (r.open) { (what as HTMLButtonElement).type = "button"; what.setAttribute("data-key", `open ${r.key}`); listen.call(what, "click", () => r.open?.()); }
        li.append(box, when);
        const { act } = r;
        if (act) {
          const b = doc.createElement("button");
          b.type = "button";
          b.className = "mt-act";
          b.setAttribute("data-key", `act ${r.key}`);
          b.textContent = act.label;
          b.disabled = busy;
          b.setAttribute("aria-label", `${act.label}: ${act.about}`);
          listen.call(b, "click", (e) => { if (e.isTrusted) void run({ label: act.label, run: act.run, stay: true }); });
          li.append(b);
        }
        list.append(li);
      }
      if (v.rest) { const li = doc.createElement("li"), more = doc.createElement("button"); more.type = "button"; more.textContent = `Show ${v.rest} more`; more.setAttribute("data-key", "more"); listen.call(more, "click", () => { most += MORE_ROWS; draw(); }); li.append(more); list.append(li); }
      row.append(list);
    }
    if (v.choices.length) {
      const box = doc.createElement("div");
      box.className = "mt-do";
      for (const c of v.choices) {
        const b = doc.createElement("button");
        b.type = "button";
        b.textContent = c.label;
        b.disabled = busy;
        b.setAttribute("data-key", c.go ? `go ${c.go}` : c.label);
        if (c.primary) b.setAttribute("data-primary", "");
        if (c.danger) b.setAttribute("data-danger", "");
        // The app's own code is in this page too: only a press a person made may change who sees the records (`listen`).
        listen.call(b, "click", (e) => { if (e.isTrusted) void run(c); });
        box.append(b);
      }
      row.append(box);
    }
    if (error) { const p = doc.createElement("p"); p.className = "mt-error"; p.setAttribute("role", "alert"); p.textContent = error; row.append(p); }
    bar.append(row);
    if (busy || !(focusNext || hadFocus)) return;
    // The pressed button is gone: a person on the keyboard goes on from the first choice of what came instead. Drawn again because
    // someone else did something, they stay where they were; where that is gone, the last choice, which never changes anything.
    const all = [...bar.querySelectorAll("button")];
    (focusNext ? all[0] : all.find((b) => b.getAttribute("data-key") === held) ?? all.at(-1))?.focus();
    focusNext = false;
  }

  const off = team.onState(() => { void count().then(draw); });
  // An app that rewrites its page takes the line out with it: put it back.
  const watch = new MutationObserver(() => { if (!gone && !bar.hidden && (!bar.isConnected || bar.parentNode !== (doc.querySelector("[data-mini-team]") ?? bar.parentNode))) place(); });
  watch.observe(doc.body, { childList: true, subtree: true });
  void count().then(draw);
  // Whether the records are shared already is known first: then there is nothing to ask.
  onAsk?.(() => { void Promise.resolve(team.checked).then(async () => { asked = true; await count(); draw(); }); });
  return () => { gone = true; off(); watch.disconnect(); bar.remove(); style.remove(); };
}
