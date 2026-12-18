// The session's one voice on screen (Labs, "Hear live sessions calmly"; the rules are in voice.ts).
//
// - LiveVoice: the two hidden live regions every line goes out through (polite, and assertive for alerts), the person's
//   typing (so news waits), Alt+Shift+H, and the Recently said sheet.
// - useBoardVoice: tells the voice what other people did to the board.
// - VoiceLine: a status line that goes through the voice while it is on, and stays the plain hidden status line it
//   always was while it is off.
import { Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Radio } from "@mini/kit";
import type { Board } from "./model";
import {
  activeVoice, boardNews, createVoice, HEAR_LABEL, HEARS, onVoice, readHear, say, seenOf, setVoice, voiceLab, writeHear,
  type Hear, type Said, type SayLevel, type Seen, type Spoken, type Voice,
} from "./voice";
import "./voice.css";

export const RECENT_TITLE = "Recently said";
/** The keys that open Recently said, from anywhere in a session, fields included. */
export const RECENT_KEYS = "Alt+Shift+H";
export function isRecentKey(e: Pick<KeyboardEvent, "altKey" | "shiftKey" | "ctrlKey" | "metaKey" | "code" | "key">): boolean {
  return e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyH" || e.key.toLowerCase() === "h");
}

/** Creative's `labsVoice` setting, followed live; off when Creative is not hosted. */
export function useVoiceLab(): boolean {
  const [on, setOn] = useState(() => { try { return voiceLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(voiceLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Whether the voice is on just now, for a component far from the session's own state. */
export function useVoiceOn(): boolean {
  const [on, setOn] = useState(() => activeVoice() !== null);
  // The voice may have started between the first draw and this effect (a child's effect runs first), so look again here.
  useEffect(() => { setOn(activeVoice() !== null); return onVoice((v) => setOn(v !== null)); }, []);
  return on;
}

function editable(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA";
}

/**
 * The voice of an open session. Draws only its two hidden live regions until the person opens Recently said.
 * `onGo` takes the keyboard to a card on the board, for a line about a card.
 */
export function LiveVoice({ onGo, cardHere, open: openProp, onOpenChange }: { onGo?: (card: string) => void; cardHere?: (card: string) => boolean; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const voice = useRef<Voice | null>(null);
  if (!voice.current) voice.current = createVoice(undefined, readHear());
  const [polite, setPolite] = useState<Spoken | null>(null);
  const [assertive, setAssertive] = useState<Spoken | null>(null);
  const [, setTick] = useState(0);
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  const setOpen = (o: boolean) => { setOpenOwn(o); onOpenChange?.(o); };
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const v = voice.current;
    if (!v) return undefined;
    setVoice(v);
    const off = v.on((s) => {
      setTick((n) => n + 1);
      if (!s) return;
      (s.region === "assertive" ? setAssertive : setPolite)(s);
    });
    // Typing in any field of the app holds other people's news until the person pauses.
    const onInput = (e: Event) => { if (editable(e.target)) v.typing(); };
    document.addEventListener("input", onInput, true);
    return () => {
      off();
      document.removeEventListener("input", onInput, true);
      if (activeVoice() === v) setVoice(null);
      v.dispose();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isRecentKey(e) || e.defaultPrevented || e.isComposing || e.repeat) return;
      e.preventDefault();
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(!open);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // An alert is cleared after a while, so it is not read again by someone walking the page.
  useEffect(() => {
    if (!assertive) return;
    const t = setTimeout(() => setAssertive(null), 5000);
    return () => clearTimeout(t);
  }, [assertive]);

  return (
    <>
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{polite && <span key={polite.seq}>{polite.text}</span>}</div>
      <div class="sr-only" role="alert" aria-live="assertive" aria-atomic="true">{assertive && <span key={assertive.seq}>{assertive.text}</span>}</div>
      {open && (
        <RecentlySaid voice={voice.current} onGo={onGo} cardHere={cardHere} onClose={() => {
          setOpen(false);
          const back = opener.current;
          opener.current = null;
          if (back?.isConnected) setTimeout(() => back.focus(), 0);
        }} />
      )}
    </>
  );
}

/** "just now", "1 min ago", "12 min ago", then the clock time. */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const LEVEL_WORD: Record<SayLevel, string> = { alert: "Important", status: "", news: "" };

/** Everything the voice said lately, newest first, and how much news to hear. */
export function RecentlySaid({ voice, onGo, cardHere = () => true, onClose, now = Date.now() }: { voice: Voice; onGo?: (card: string) => void; cardHere?: (card: string) => boolean; onClose: () => void; now?: number }) {
  const [hear, setHearState] = useState<Hear>(voice.hear());
  const [, setTick] = useState(0);
  useEffect(() => voice.on(() => setTick((n) => n + 1)), [voice]);
  const lines = voice.history();
  const choose = (h: Hear) => { voice.setHear(h); writeHear(h); setHearState(h); };
  return (
    <Dialog title={RECENT_TITLE} sub="What this session said out loud, newest first." class="creative-recent" width={480} onClose={onClose}
      footer={<><span class="grow muted recent-keys">{RECENT_KEYS} opens this</span><Button kind="primary" onClick={onClose}>Close</Button></>}>
      {lines.length === 0
        ? <p class="muted recent-empty">Nothing yet. When people add cards, vote or react, it shows here.</p>
        : (
          <ol class="recent-list">
            {lines.map((l) => { const card = l.card; return <RecentLine key={l.id} line={l} now={now} onGo={onGo && card && cardHere(card) ? () => { onClose(); onGo(card); } : undefined} />; })}
          </ol>
        )}
      <fieldset class="recent-hear">
        <legend>What to hear from other people</legend>
        {HEARS.map((h) => <Radio key={h} name="creative-hear" checked={hear === h} onChange={() => choose(h)} label={HEAR_LABEL[h]} />)}
        <p class="muted recent-note">Time running out, and what you do yourself, are always said.</p>
      </fieldset>
    </Dialog>
  );
}

function RecentLine({ line, now, onGo }: { line: Said; now: number; onGo?: () => void }) {
  const level = LEVEL_WORD[line.level];
  return (
    <li class="recent-line" data-level={line.level} data-heard={line.heard ? undefined : "no"}>
      <span class="recent-text">{level && <Fragment><strong>{level}:</strong>{" "}</Fragment>}{line.text}</span>
      <span class="recent-meta muted">
        {agoText(line.at, now)}{!line.heard && " · not read out"}
      </span>
      {onGo && <Button kind="ghost" size="sm" onClick={onGo}>Go to card</Button>}
    </li>
  );
}

/**
 * Tells the voice what other people did to the board. Quiet until the board has loaded, and quiet for the change that
 * shows the votes, which would otherwise come out as everyone's votes at once.
 */
export function useBoardVoice(board: Board, me: { id: string; name: string }, opts: { ready: boolean; veiled: boolean }): void {
  const seen = useRef<{ map: Map<string, Seen>; veiled: boolean } | null>(null);
  const on = useVoiceOn();
  useEffect(() => {
    if (!on || !opts.ready) { seen.current = null; return; }
    const before = seen.current;
    seen.current = { map: seenOf(board), veiled: opts.veiled };
    if (!before || before.veiled !== opts.veiled) return;
    // The card the keyboard is on: a change there is this person's own, said by the status line as they make it.
    const current = document.activeElement instanceof HTMLElement ? document.activeElement.closest("[data-card]")?.getAttribute("data-card") ?? null : null;
    for (const s of boardNews(before.map, board, me, { current, veiled: opts.veiled })) say(s);
  }, [board, on, opts.ready, opts.veiled]);
}

/**
 * A hidden status line. While the voice is on, each new text goes through it (the line itself draws nothing); while it
 * is off, this is the same `role="status"` span the screen had before.
 */
export function VoiceLine({ text, level = "status" }: { text: string; level?: SayLevel }) {
  const on = useVoiceOn();
  const last = useRef(text);
  useEffect(() => {
    const was = last.current;
    last.current = text;
    if (on && text && text !== was) say({ text, level });
  }, [text, on]);
  return on ? null : <span class="sr-only" role="status">{text}</span>;
}
