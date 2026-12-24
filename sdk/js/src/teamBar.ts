// The one line in an app that shares records: who can see them, and the way to change that (docs/design/builder-team-data.md).
// Mini draws it, not the app, so every app says it the same way and no app can leave it out. Nothing is drawn where there is
// nothing to share with. The app may say where it goes with an element marked `data-mini-team`; otherwise it is the first
// thing on the page. Plain DOM: this runs inside a page that has no framework.
import type { TeamRecords, TeamState } from "./teamRecords";

type Panel = "none" | "share" | "manage" | "stop";
interface Choice { label: string; run?: () => Promise<void>; go?: Panel; primary?: true; danger?: true }
export interface BarView { icon: "mine" | "team"; text: string; more?: string; choices: Choice[] }

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What the line says and offers, as plain data. */
export function barView(s: TeamState, panel: Panel, mine: number, team: Pick<TeamRecords, "share" | "join" | "leave" | "stop" | "dismiss" | "resend" | "letGo" | "deleteKept">): BarView | null {
  const cancel: Choice = { label: "Cancel", go: "none" };
  const lost: Choice[] = s.unsent ? [{ label: "Send again", primary: true, run: () => team.resend() }, { label: "Let them go", danger: true, run: () => team.letGo() }] : [];
  if (s.notice && lost.length) return { icon: s.using, text: s.notice, choices: [...lost, { label: "Later", run: async () => team.dismiss() }] };
  if (s.notice) return { icon: s.using, text: s.notice, choices: [{ label: "Got it", run: async () => team.dismiss() }] };
  if (s.removed) return { icon: "mine", text: `You can no longer see the records shared in ${s.workspace}.`, more: "You are using your own records on this device.", choices: [] };
  if (!s.available) return null;
  if (s.using === "team") {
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
      more: `${s.sharedBy ? `${s.sharedBy} shared them. ` : ""}Guests and viewers can look but not change them. The app can show the names of those who use it.`,
      choices: [
        { label: "Use only my own records", run: () => team.leave() },
        ...(s.canStop ? [{ label: "Stop sharing for everyone", go: "stop" as const }] : []),
        cancel,
      ],
    };
    const tail = s.opening ? "Opening the records…" : s.unsent ? `${n(s.unsent, "change")} ${s.unsent === 1 ? "is" : "are"} waiting on this device.` : s.offline ? "You are offline. Changes are sent when you are back." : s.readOnly ? "You can look but not change them." : undefined;
    return { icon: "team", text: `Shared with ${s.workspace}`, ...(tail ? { more: tail } : {}), choices: [...(s.offline ? [] : lost), { label: "Manage", go: "manage" }] };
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
  "[data-mini-team-bar] .mt-error{flex-basis:100%;margin:4px 0 0;color:var(--danger,inherit)}",
  "@media (pointer:coarse){[data-mini-team-bar] button{min-height:44px}}",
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
export function mountTeamBar(team: TeamRecords, doc: Document, onAsk?: (cb: () => void) => void): () => void {
  const SVG = "http://www.w3.org/2000/svg";
  const bar = doc.createElement("section");
  bar.setAttribute("data-mini-team-bar", "");
  bar.setAttribute("aria-label", "Who can see these records");
  const style = doc.createElement("style");
  style.textContent = CSS;
  doc.head.append(style);
  let panel: Panel = "none", mine = 0, busy = false, error = "", gone = false, focusNext = false, asked = false;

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
    if (c.go !== undefined) { panel = c.go; await count(); draw(); return; }
    busy = true; draw();
    try { await c.run?.(); panel = "none"; }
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
    const v = barView(team.state(), panel, mine, team);
    const hadFocus = bar.contains(doc.activeElement);
    bar.replaceChildren();
    bar.hidden = !v;
    if (!v) { panel = "none"; return; }
    place();
    bar.toggleAttribute("data-open", v.choices.length > 1);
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
    if (v.choices.length) {
      const box = doc.createElement("div");
      box.className = "mt-do";
      for (const c of v.choices) {
        const b = doc.createElement("button");
        b.type = "button";
        b.textContent = c.label;
        b.disabled = busy;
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
    // The pressed button is gone: a person on the keyboard goes on from the first choice of what came instead.
    if ((focusNext || hadFocus) && !busy) { bar.querySelector("button")?.focus(); focusNext = false; }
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
