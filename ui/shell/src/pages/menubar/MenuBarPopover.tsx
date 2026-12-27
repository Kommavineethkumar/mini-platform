// Mini's menu bar window (?menubar=1; the tray on Windows): ask, see, start. One box takes a message, an app to build or a note; under
// it is what waits for the person, what is at work and what to go back to. A message turns the window into its conversation, and one
// button turns it into the control panel (ControlPanel.tsx). It draws the
// glance model the main shell publishes (state/glanceModel.ts), falls back to the background snapshot's counts until one arrives, and
// keeps nothing itself. The window is as tall as what it shows. Locked, it shows counts only (Item 11).
import * as MINI from "@mini/types/appIds";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Icon, IconButton, Kbd, MenuItem, MenuSep, platformKind, Popover } from "@mini/kit";
import { closeMenubarPopover, holdMenubarWindow, menubarSession, requestMenubarReady, sendMenubarAction, sizeMenubarPopover } from "../../state/desktopBridge";
import type { GlanceAskTo, GlanceBot } from "../../state/glanceChat";
import { type GlanceModel, menubarActivities } from "../../state/glanceModel";
import { glance, sendGlanceAct } from "../../state/glancePresenter";
import { formatChord, osOf } from "../../state/shortcutsModel";
import { filesPending, forgetPickedFiles } from "../../state/pickedFiles";
import { forgetPicture, picturePending } from "../../state/screenPicture";
import type { Attachment } from "./attach";
import { AskBox } from "./AskBox";
import { Apps, ControlPanel } from "./ControlPanel";
import { Conversation, lastAsked } from "./Conversation";
import { glanceIsQuiet, NeedsYou, PickUp, QuickActions, rowIcon, StatusRow, WorkingNow } from "./GlanceSections";
import type { MiniMood } from "./MiniFace";
import { endTalk, TalkBar } from "./TalkBar";
import { canRecord, wireTalkMic } from "./talkMic";
import { CloseKept, isKept, KeepOpenItem, useHeadDrag } from "./tearOff";
import { Face, WhoName } from "./Who";
import { useMenubarUnfold } from "./unfold";
import { foldWidget, forgetTyped } from "./WidgetUnfold";
import "./menubar.css";

/** How long Pause pauses background work: crates/mini-desktop/src/background.rs `PAUSE_MINUTES`, which the op runs. */
export const PAUSE_MINUTES = 60;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const pauseSpan = (m: number) => (m % 60 === 0 ? plural(m / 60, "hour") : plural(m, "minute"));
/** The same words as the tray menu's items (background.rs), so the two never disagree about what Pause does. */
export const PAUSE_LABEL = `Pause background work for ${pauseSpan(PAUSE_MINUTES)}`;
export const RESUME_LABEL = "Resume background work";
/**
 * The system-wide palette key the desktop app registers (crates/mini-desktop/src/app.rs: Super+Shift+K on a Mac,
 * Control+Shift+K elsewhere). It is a fixed OS hotkey, not one of the person's shortcuts, so it is never rebound.
 */
export const GLOBAL_PALETTE_CHORD = "Mod+Shift+K";
const os = osOf(platformKind());
/** A conversation that moved this recently is what the window opens on; an older one waits as a row. */
export const CHAT_FRESH_MS = 10 * 60_000;
/** What a person with nothing here yet can press: each only fills the box. */
export const STARTERS: readonly { to: GlanceAskTo; text: string }[] = [
  { to: "agent", text: "What can you do for me?" },
  { to: "agent", text: "Summarise my notes from this week" },
  { to: "builder", text: "A habit tracker with a weekly chart" },
];

const FOCUSABLE = "button:not(:disabled):not([tabindex='-1']), textarea, input[type='text'], a[href], [tabindex='0']";

const QUIET_LINE = "All quiet";

/** How long a pause still lasts, or empty when nothing is paused. */
const pauseLeft = (until: number | null, now: number): string => (until && until > now ? `${Math.max(1, Math.ceil((until - now) / 60_000))} min left` : "");

/** The head's one line under the name: what Mini is doing right now, in a few plain words. */
export function headLine(o: { locked: boolean; pausedUntil: number | null; now: number; waiting: number; running: number }): string {
  if (o.locked) return "Locked";
  const left = pauseLeft(o.pausedUntil, o.now);
  if (left) return `Paused · ${left}`;
  // Both together leave out "for you", so neither is cut off beside the buttons.
  if (o.waiting > 0 && o.running > 0) return `${o.waiting} waiting · ${o.running} running`;
  return o.waiting > 0 ? `${o.waiting} waiting for you` : o.running > 0 ? `${o.running} running` : QUIET_LINE;
}

/** How many things are at work: activities, runs, and the answer being written here when no row stands for it yet. */
export const runningOf = (m: GlanceModel): number => menubarActivities(m).going + Math.max(m.work?.length ?? 0, m.chat?.busy ? 1 : 0);

/** Tells the desktop how tall the window should be: everything but the scrolling part, and the whole of what scrolls. */
function useFit(root: { current: HTMLDivElement | null }, on: boolean, opening: { current: boolean }, phase?: string) {
  const again = useRef(() => {});
  // The window opened: what arrived on the way is fitted now.
  useLayoutEffect(() => { if (!opening.current) again.current(); }, [phase]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !on || typeof ResizeObserver === "undefined") return;
    let last = 0;
    const measure = () => {
      const body = el.querySelector<HTMLElement>(".mb-body"), flow = el.querySelector<HTMLElement>(".mb-flow");
      // It keeps its size while it can be seen to open.
      if (!body || !flow || opening.current) return;
      // `scrollHeight`: something tall just arrived (a picture in the box) and does not fit the window as it is.
      const h = Math.ceil(Math.max(el.offsetHeight, el.scrollHeight) - body.clientHeight + flow.offsetHeight);
      if (Math.abs(h - last) < 2) return;
      last = h;
      sizeMenubarPopover(h);
    };
    const ro = new ResizeObserver(measure);
    const watch = () => { for (const x of el.querySelectorAll(".mb-flow, .mb-ask, .mb-talk, .mb-head")) ro.observe(x); };
    const mo = new MutationObserver(() => { watch(); measure(); });
    watch(); measure();
    again.current = measure;
    mo.observe(el, { childList: true, subtree: true });
    return () => { ro.disconnect(); mo.disconnect(); again.current = () => {}; };
  }, [on]);
}

function More({ paused, model }: { paused: boolean; model: GlanceModel | null }) {
  const btn = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const go = (fn: () => void) => () => { setAt(null); fn(); };
  return (
    <span ref={btn}>
      <IconButton icon="more" label="More" haspopup="menu" expanded={!!at} onClick={() => { const r = btn.current?.getBoundingClientRect(); setAt(at || !r ? null : { x: r.right - 260, y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} label="More" onClose={() => setAt(null)}>
          <MenuItem icon={paused ? "play" : "pause"} onClick={go(() => sendMenubarAction(paused ? "resume" : "pause"))}>{paused ? RESUME_LABEL : PAUSE_LABEL}</MenuItem>
          <MenuItem icon="server" onClick={go(() => sendMenubarAction("running"))}>Background tasks</MenuItem>
          <KeepOpenItem go={go} />
          <MenuSep />
          {model && <MenuItem icon="sliders" onClick={go(() => { void sendGlanceAct({ kind: "open", target: "customize" }); })}>Customise this window…</MenuItem>}
          <MenuItem icon="gear" onClick={go(() => sendMenubarAction("settings"))}>Settings</MenuItem>
          <MenuSep />
          <MenuItem icon="logout" onClick={go(() => sendMenubarAction("quit"))}>Quit Mini</MenuItem>
        </Popover>
      )}
    </span>
  );
}

/** What the box just made: a note, or an app draft in the Builder. */
function Made({ made }: { made: NonNullable<GlanceModel["made"]> }) {
  return (
    <div class="mb-made" role="status" data-error={made.error ? "" : undefined} aria-busy={made.busy ? "true" : undefined}>
      <span class={`mb-act-ico${made.busy ? " is-live" : ""}`}><Icon name={made.error ? "warn" : rowIcon(made.to === "builder" ? MINI.builder : MINI.notes)} size={15} /></span>
      <span class="mb-act-text"><span class="ttl">{made.title}</span><span class="sub">{made.line}</span></span>
      {made.canOpen && <Button size="sm" onClick={() => { void sendGlanceAct({ kind: "open", target: "made" }); }}>Open</Button>}
      {!made.busy && <IconButton icon="x" label="Dismiss" onClick={() => { void sendGlanceAct({ kind: "made", op: "clear" }); }} />}
    </div>
  );
}

function Snapshot() {
  const snap = menubarSession.value.snapshot;
  const tiles = [
    { n: snap.pendingApprovals, name: "Approvals", say: "Pending approvals", op: "open", attn: true },
    { n: snap.services, name: "Services", say: "Running services", op: "running" },
    { n: snap.routines, name: "Routines", say: "Scheduled routines", op: "running" },
  ].filter((t) => t.n > 0);
  // A count shows only when it is above 0 (a tile that says 0 needs nothing); with all three at 0 the row is left out.
  if (!tiles.length) return null;
  return (
    <div class="mb-metrics">
      {tiles.map((t) => (
        <button type="button" key={t.name} class={`mb-stat${t.attn ? " attn" : ""}`} aria-label={`${t.say}: ${t.n}`} onClick={() => sendMenubarAction(t.op)}>
          <span class="v">{t.n}</span><span class="k">{t.name}</span>
        </button>
      ))}
    </div>
  );
}

/** The scrolling middle. `mb-flow` is as tall as its content, which is what the window is fitted to. */
const Body = ({ children, chat }: { children: ComponentChildren; chat?: boolean }) => <div class={`mb-body${chat ? " is-chat" : ""}`}><div class="mb-flow">{children}</div></div>;

export function MenuBarPopover() {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [view, setView] = useState<"home" | "chat" | "panel">("home");
  // The window opens on whichever of its two resting views was used last.
  const rest = useRef<"home" | "panel">("home");
  const show = (v: "home" | "panel") => { rest.current = v; setView(v); };
  const [mode, setMode] = useState<GlanceAskTo>("agent");
  // What is typed and not sent stays while the window is hidden: a click outside closes it, and must not lose the words.
  const [text, setText] = useState("");
  // Copied things and files wait in this window only, so while there are any the desktop holds on to it when it closes. It still lets go when
  // memory is critical, and the next window then says that they are gone.
  const [files, setFiles] = useState<readonly Attachment[]>([]);
  const [gone, setGone] = useState(false);
  const holding = files.length > 0, held = useRef(false);
  useEffect(() => { if (holding !== held.current) { held.current = holding; holdMenubarWindow(holding); } }, [holding]);
  // The desktop lets the hidden window go after a while, so what it is left with is handed to the main shell, and a new window starts
  // from that. It is taken up once, before the person has done anything in this one.
  const fresh0 = useRef(true);
  const { shown, snapshot: snap } = menubarSession.value;
  // The desktop learns of a lock before the main shell republishes: a model made for an unlocked session is not drawn then.
  const model = glance.value && (!snap.locked || glance.value.audience === "locked") ? glance.value : null;
  const locked = snap.locked || model?.audience === "locked";
  // What was copied may be private: a lock puts it away, as it does what was asked.
  useEffect(() => { if (locked) { setFiles([]); forgetPicture(); forgetPickedFiles(); forgetTyped(); } }, [locked]);
  const chat = !locked ? model?.chat : undefined;
  const modes = (!locked && model?.ask) || [];
  // Who the conversation is with: Mini, or a bot. The one held may be with someone else than the one picked just now.
  const [who, setWho] = useState<GlanceBot | null>(null);
  const talk = chat && (chat.with?.id ?? "") === (who?.id ?? "") ? chat : undefined;
  // The person talks to Mini here: the bar stands where the box is until they end it.
  const talking = !locked ? model?.talk : undefined;
  const talkBtn = useRef<HTMLButtonElement>(null);
  const inChat = view === "chat" && !locked && !!model && (!!talk || !!who || !!talking);
  const bots = (modes.includes("agent") && model?.bots) || [];
  const pick = (b: GlanceBot | null) => {
    if (talking) endTalk();
    setWho(b);
    if (b || (chat && !chat.with)) setView("chat"); else show("home");
    requestAnimationFrame(() => input.current?.focus());
  };
  const stays = isKept();
  const [heldFromHome, setHeldFromHome] = useState(false);
  useEffect(() => { if (view !== "chat") setHeldFromHome(false); }, [view]);
  // Opening shows a conversation that is still going or just ended; settled in layout so the first frame and unfold target the right view.
  const aside = useRef(false);
  useLayoutEffect(() => {
    // Only stepping aside for a picture or files for the box: it comes back to the view the person left, whatever that was.
    if (!shown) { aside.current = picturePending.peek() || filesPending.peek(); return; }
    const c = glance.peek()?.chat;
    if (aside.current) aside.current = false;
    else if (c && (c.busy || Date.now() - c.at < CHAT_FRESH_MS)) { setWho(c.with ?? null); setView("chat"); } else { setWho(null); setView(rest.current); }
  }, [shown]);
  // The pause countdown moves while the window is up, and only then.
  const [clock, setClock] = useState(() => Date.now());
  const pausing = shown && !locked && snap.pausedUntil !== null;
  useEffect(() => {
    if (!pausing) return;
    setClock(Date.now());
    const t = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [pausing, snap.pausedUntil]);
  const paused = !locked && snap.pausedUntil !== null && snap.pausedUntil > Math.max(clock, Date.now());
  const waiting = model ? model.counts.requests : snap.pendingApprovals;
  const running = model ? runningOf(model) : 0;
  const face: MiniMood = locked ? "paused" : talking?.phase === "listening" ? "listening" : talking?.phase === "speaking" ? "speaking" : paused ? "paused" : waiting > 0 ? "needs-you" : chat?.busy ? "thinking" : running > 0 ? "working" : "idle";
  const inPanel = view === "panel" && !!model && !locked;
  const now = modes.includes(mode) ? mode : modes[0] ?? "agent";
  const unfold = useMenubarUnfold(root, { mood: face, viewKey: `${inChat ? "chat" : inPanel ? "panel" : "home"}:${who?.id ?? ""}` });
  useFit(root, shown, unfold.opening, unfold.phase);
  useHeadDrag(root);

  const kept = model?.keep;
  useEffect(() => {
    if (!model || locked || !fresh0.current) return;
    fresh0.current = false;
    if (!kept) return;
    if (kept.text) setText((t) => t || (kept.text ?? ""));
    if (kept.to) setMode(kept.to);
    if (kept.files) setGone(true);
    if (kept.view === "panel") { rest.current = "panel"; setView((v) => (v === "home" ? "panel" : v)); }
  }, [model, locked]);
  const left = useRef({ text, mode, holding, sent: "{}" });
  left.current.holding = holding; left.current.text = text; left.current.mode = mode;
  useEffect(() => {
    if (shown || fresh0.current || locked) return;
    const { text: words, mode: to } = left.current;
    const keep = { ...(words.trim() ? { text: words, to } : {}), ...(left.current.holding ? { files: true as const } : {}), ...(rest.current === "panel" ? { view: "panel" as const } : {}) };
    const json = JSON.stringify(keep);
    if (json === left.current.sent) return;
    left.current.sent = json;
    void sendGlanceAct({ kind: "keep", keep });
  }, [shown]);

  const write = (to: GlanceAskTo) => { show("home"); setMode(to); requestAnimationFrame(() => input.current?.focus()); };
  const back = () => { if (talking) endTalk(); setWho(null); write("agent"); };
  const here = canRecord() && modes.includes("agent");
  const startTalk = async (): Promise<string | undefined> => {
    // This window cannot listen (Linux), or Mini's agent is not there to answer in it: Mini opens and does.
    if (!here) { sendMenubarAction("voice"); return; }
    const b = view === "chat" ? who : null;
    const r = await sendGlanceAct({ kind: "talk", op: "start", ...(b ? { bot: b.id } : {}) });
    if (!r.ok) return r.message || "That did not work.";
    if (view !== "chat") setWho(null);
    setView("chat");
  };
  // The keyboard goes to the bar's button as it comes, and back to the box as it goes.
  const wasTalking = useRef(false);
  useEffect(() => {
    if (!!talking === wasTalking.current) return;
    wasTalking.current = !!talking;
    if (talking && shown) setView("chat");
    if (shown && (talking || inChat)) requestAnimationFrame(() => (talking ? talkBtn.current : input.current)?.focus());
  }, [!!talking, inChat]);
  // Closed in the middle of saying something: the words wait in the box, not sent.
  const left0 = !locked && shown ? model?.said : undefined;
  useEffect(() => {
    if (!left0) return;
    setMode("agent");
    setText((t) => (t.trim() ? `${t.trimEnd()} ${left0.text}` : left0.text));
    void sendGlanceAct({ kind: "talk", op: "took", id: left0.id });
  }, [left0?.id]);
  const live = useRef({ deep: false, talking: false, back, type: (_: string) => {} });
  live.current = { deep: inChat || inPanel, talking: inChat && !!talking, back, type: (k) => {
    // Typing while talking is going on by typing.
    if (inChat && talking) { setText((t) => t + k); endTalk(); } else if (inPanel && modes.length) { setText((t) => t + k); write("agent"); }
  } };
  useEffect(() => {
    requestMenubarReady();
    wireTalkMic();
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // Escape goes one step back: a menu closes itself first, then the conversation, the panel or a widget's rows, then the window.
      if (e.key === "Escape") {
        e.preventDefault();
        if (live.current.talking) endTalk(); else if (live.current.deep) live.current.back(); else if (!foldWidget() && !menubarSession.peek().kept) closeMenubarPopover();
        return;
      }
      if (e.altKey || e.metaKey || e.ctrlKey || document.querySelector("[role='menu']")) return;
      const typing = document.activeElement === input.current;
      // Page Up and Page Down read on in the middle, also from the box: a long answer has nothing in it to walk to.
      if (e.key === "PageDown" || e.key === "PageUp") {
        const body = root.current?.querySelector<HTMLElement>(".mb-body");
        if (!body || body.scrollHeight <= body.clientHeight) return;
        e.preventDefault();
        body.scrollTop += (e.key === "PageDown" ? 1 : -1) * Math.max(40, body.clientHeight - 40);
        return;
      }
      // Typing anywhere writes in the box, whatever has the focus.
      if (!typing && e.key.length === 1 && e.key !== " ") {
        if (input.current) input.current.focus(); else { e.preventDefault(); live.current.type(e.key); }
        return;
      }
      // Up and Down walk every control in order, Home and End jump to the ends: the whole window works from the keyboard. In the
      // box they move in its words, and leave it from an empty one.
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      if (typing && input.current?.value) return;
      const all = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      if (!all.length) return;
      e.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1
        : e.key === "ArrowDown" ? (at + 1) % all.length : (at <= 0 ? all.length - 1 : at - 1);
      all[next]?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What had the keyboard is gone (a request that was answered, a button of the view just left): it goes on in the box, or from the
  // first control of a view without one, and never on something a second press of the same key could decide.
  const had = useRef<Element | null>(null);
  useEffect(() => {
    const el = root.current;
    const on = (e: FocusEvent) => { had.current = e.target as Element; };
    el?.addEventListener("focusin", on);
    return () => el?.removeEventListener("focusin", on);
  }, []);
  useLayoutEffect(() => {
    if (!shown || !had.current || had.current.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    had.current = null;
    (input.current ?? root.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
  });

  // Opening puts the keyboard on the first thing that needs the person, else in the box.
  useEffect(() => {
    if (!shown) return;
    const t = requestAnimationFrame(() => (root.current?.querySelector<HTMLElement>("[data-needs]") ?? input.current ?? root.current?.querySelector<HTMLElement>(".mb-tile"))?.focus());
    return () => cancelAnimationFrame(t);
  }, [shown]);

  // One polite announcement when a request arrives, and when an answer does, while the window is up.
  const [said, setSaid] = useState("");
  const seen = useRef<number | null>(null);
  const pending = model?.counts.requests ?? null;
  useEffect(() => {
    if (pending !== null && seen.current !== null && pending > seen.current) {
      const first = model?.requests[0];
      setSaid(first && !locked ? `New request from ${first.appName}` : "A new request is waiting");
    }
    if (pending !== null && seen.current !== null && pending < seen.current) setSaid("");
    seen.current = pending;
  }, [pending]);
  const wasBusy = useRef(false);
  useEffect(() => {
    // Emptied as the next one starts, so the same words are said again when it ends.
    if (chat?.busy) setSaid("");
    else if (wasBusy.current && chat) {
      const name = chat.with?.title ?? "Mini", end = chat.turns[chat.turns.length - 1]?.state;
      setSaid(end === "error" ? `${name} could not answer` : end === "stopped" ? `${name} stopped` : `${name} answered`);
    }
    wasBusy.current = !!chat?.busy;
  }, [chat?.busy]);

  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(navigator.onLine === false);
    window.addEventListener("online", on); window.addEventListener("offline", on);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", on); };
  }, []);

  const state = headLine({ locked, pausedUntil: snap.pausedUntil, now: Date.now(), waiting, running });
  // In the conversation, what this run is doing and what it waits for is said once, under the words that started it. The head only
  // adds what is not on this screen: a pause, and other work.
  const others = running - (chat?.busy ? 1 : 0);
  const line = !inChat || pauseLeft(snap.pausedUntil, Date.now()) ? state : others > 0 ? `${others} more running` : who?.line ?? "Your conversation";
  const box = { modes, text, onText: setText, files, onFiles: setFiles, gone, onGone: () => setGone(false), inputRef: input, voice: !!model?.voice && !(here && chat?.busy), onVoice: startTalk };
  const fresh = !!model && glanceIsQuiet(model) && !model.recent?.length && !model.made && !chat && !model.widgets.length && !model.status.length;

  return (
    <>
    {/* `is-open` is on only while the window is up, so the open motion plays again each time it appears. Going back into its icon it is
        still up, and the styles are those of the way out (unfold.css), run backwards. */}
    <div class={`mb-pop${shown || unfold.phase === "fold" ? " is-open" : ""}`} data-unfold={unfold.phase === "fold" ? "play" : unfold.phase} data-view={inChat ? "chat" : inPanel ? "panel" : "home"} data-kept={stays ? "" : undefined} role="dialog" aria-label={inPanel ? "Mini, control panel" : "Mini"} ref={root}>
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{said}</div>
      {inChat ? (
        // The conversation has Mini on top, looking at the person: what it does while it works is said by its face and the line under it.
        <div class="mb-head is-chat">
          <span class="mb-side"><IconButton icon="left" label="Back" onClick={back} /></span>
          <div class="mb-title">
            <Face who={who} mood={face} size={52} />
            <WhoName who={who} bots={bots} onPick={pick} />
            <span class="mb-line" key={line}>{line}</span>
          </div>
          <span class="mb-side is-end">
            {talk && !talk.busy && !who && !talking && <IconButton icon="plus" label="New chat" onClick={() => { void sendGlanceAct({ kind: "chat", op: "clear" }); back(); }} />}
            <IconButton icon="popout" label="Open Mini" onClick={() => { if (talk?.canOpen) void sendGlanceAct({ kind: "open", target: "chat" }); else sendMenubarAction("open"); }} />
            <CloseKept />
          </span>
        </div>
      ) : (
        <div class="mb-head">
          {/* Keyed: one button never turns into another under the keyboard. */}
          {inPanel ? <IconButton key="back" icon="left" label="Back" onClick={back} /> : <Face who={null} mood={face} />}
          <div class="mb-title">
            {inPanel ? <span class="mb-name">Control panel</span> : <WhoName who={null} bots={bots} onPick={pick} />}
            <span class="mb-line" key={line}>{line}</span>
          </div>
          {!locked && (stays ? <IconButton icon="popout" label="Open Mini" onClick={() => sendMenubarAction("open")} />
            : <Button size="sm" kind="ghost" icon="popout" onClick={() => sendMenubarAction("open")}>Open Mini</Button>)}
          {!locked && model && !inPanel && <IconButton key="grid" icon="grid" label="Control panel" onClick={() => show("panel")} />}
          {!locked && <More paused={paused} model={model} />}
          <CloseKept />
        </div>
      )}

      {locked ? (
        <Body>
          <div class="mb-locked-card" role="status">
            <span class="mb-locked-ico"><Icon name="lock" size={20} color="var(--muted)" /></span>
            <div class="ttl">Mini is locked</div>
            <div class="sub">What Mini is doing, and anything you asked here, is hidden until you unlock it.</div>
            {model && (model.counts.requests > 0 || model.counts.activities > 0) && (
              <div class="mb-locked-counts">
                {[model.counts.requests > 0 && `${model.counts.requests} waiting for you`, model.counts.activities > 0 && `${model.counts.activities} running`].filter(Boolean).join(" · ")}
              </div>
            )}
            <Button kind="primary" onClick={() => sendMenubarAction("open")}>Unlock Mini</Button>
          </div>
        </Body>
      ) : inChat && model ? (
        <>
          <Body chat>
            {talk ? <Conversation chat={talk} /> : <div class="mb-hello">{who ? "Nothing here yet. What you write goes to this bot’s own chat in the Agent." : "Say what you need. It goes into your chat with Mini, and you hear the answer."}</div>}
            <NeedsYou model={model} />
          </Body>
          {talking ? <TalkBar talk={talking} mainRef={talkBtn} /> : <AskBox {...box} modes={["agent"]} mode="agent" bot={who?.id} busy={!!chat?.busy} hint={chat?.busy ? "Write your next message" : who ? `Message ${who.title}` : "Send a message"} recall={talk && lastAsked(talk)}
            hold={chat?.busy ? "going" : chat?.turns[chat.turns.length - 1]?.state === "done" ? "done" : "stopped"} startHeld={heldFromHome} />}
        </>
      ) : inPanel ? (
        <Body>
          <ControlPanel model={model} paused={paused ? pauseLeft(snap.pausedUntil, Date.now()) : ""} modes={modes} onWrite={write} onTalk={startTalk} />
          <NeedsYou model={model} />
          <WorkingNow model={model} />
          {model.apps && <Apps apps={model.apps} />}
        </Body>
      ) : (
        <>
          {modes.length > 0 && <AskBox {...box} mode={now} onMode={setMode} busy={now === "agent" ? !!chat?.busy : !!model?.made?.busy} onSent={(to) => { if (to === "agent") { setWho(null); setView("chat"); } }}
            // Mini is busy in its own chat: the words go there and wait, with what it is writing in sight.
            onBusy={now === "agent" && chat?.busy && !chat.with ? () => { setHeldFromHome(true); setWho(null); setView("chat"); requestAnimationFrame(() => input.current?.focus()); } : undefined} />}
          <Body>
            {paused && (
              <div class="mb-notice"><Icon name="pause" size={14} /><span class="t">Background work is paused.</span><Button size="sm" label={RESUME_LABEL} onClick={() => sendMenubarAction("resume")}>Resume</Button></div>
            )}
            {!paused && offline && <div class="mb-notice"><Icon name="cloudoff" size={14} /><span class="t">You are offline. Notes still save; answers may have to wait.</span></div>}
            {model?.made && <Made made={model.made} />}
            {model ? (
              <>
                <NeedsYou model={model} />
                <WorkingNow model={model} withRows />
                {chat && (
                  <button type="button" class="mb-row is-held" onClick={() => pick(chat.with ?? null)}>
                    <Icon name="agent" size={15} />
                    <span class="t">{chat.busy ? `${chat.with?.title ?? "Mini"} is answering you` : chat.with ? `Back to ${chat.with.title}` : "Back to your conversation"}</span>
                    <Icon name="right" size={14} />
                  </button>
                )}
                <PickUp model={model} onHere={() => { setWho(null); setView("chat"); requestAnimationFrame(() => input.current?.focus()); }} onBot={pick} />
                {fresh && modes.length > 0 && (
                  <section class="mb-sec" aria-label="Try one of these">
                    <h2 class="mb-h">Try one of these</h2>
                    <div class="mb-rows">
                      {STARTERS.filter((s) => modes.includes(s.to)).map((s) => (
                        <button type="button" class="mb-row" key={s.text} onClick={() => { setMode(s.to); setText(s.text); input.current?.focus(); }}>
                          <Icon name={s.to === "builder" ? "puzzle" : "agent"} size={15} /><span class="t">{s.text}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                <StatusRow model={model} />
                <QuickActions model={model} />
              </>
            ) : <Snapshot />}
          </Body>
          <button type="button" class="mb-row mb-find" onClick={() => sendMenubarAction("palette")}>
            <Icon name="search" size={15} /><span class="t">Find anything in Mini</span><Kbd>{formatChord(GLOBAL_PALETTE_CHORD, os)}</Kbd>
          </button>
        </>
      )}
    </div>
    {unfold.layer}
    </>
  );
}
