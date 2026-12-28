// Write it down: one box, and four places what is in it can go. The greeting's composer and the "Write it down" tile are the same
// box, so the Dashboard never has two that do different things. Enter does the one that is filled in; the others are one press
// away, and the Down key at the end of the text goes to the next. The rule that picks is in @mini/sdk/write-down, and the line beside
// the buttons always says what Enter will do.
//
// What was typed leaves the box only once Mini says it arrived. Until then it stays, with a plain line about what happened, and it
// is kept in this workspace's storage so a reload brings it back.
import { signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Icon, IconButton } from "@mini/kit";
import { asDashError, type SentIntent } from "../client";
import { DEST, DESTS, dataFor, firstLine, isDest, isLong, suggest, tooLong, whenIn, type Dest, type When } from "@mini/sdk/write-down";
import { captureOpens, capturedFrom } from "../core/captures";
import type { Instance } from "../core/types";
import type { Store } from "../store";
import { useStore } from "./ctx";
import { pinShown } from "./PinTiles";

export const draftKey = (id: string): string => `capture.v1.${id}`;
const SAVE_MS = 250;
const SAID_MS = 6000;
const NO_AGENT = "The Agent isn't installed. You can get it in the Library.";
const SAMPLE = "Call the printer tomorrow at 10";

/** Which of Mini's own apps takes what is written here, for a place that has none yet. */
const TAKES: Record<Dest, { app: string; name: string }> = {
  ask: { app: "dev.mini.agent", name: "Agent" }, note: { app: "dev.mini.notes", name: "Notes" }, task: { app: "dev.mini.teamboard", name: "Board" }, event: { app: "dev.mini.schedule", name: "Schedule" },
};
/**
 * Places nothing here can take, known before anything is sent: only Mini's own apps are here and the one for it is not. With an app
 * from somebody else, or a host that does not say what is here, nobody guesses.
 */
export function without(installed: readonly string[] | null): Dest[] {
  if (!installed?.length || !installed.every((id) => /^(dev\.mini\.|core\b)/.test(id))) return [];
  return DESTS.filter((d) => d !== "ask" && !installed.includes(TAKES[d].app));
}

/** The places to offer: a task is the team's own, so it is not one for somebody who may only look here. A note and an event are their own. */
const destsFor = (store: Store): readonly Dest[] => (store.mayWrite.value ? DESTS : DESTS.filter((d) => d !== "task"));

/** Places no app here took, learned from an answer and only for the apps that were there then: Enter does not suggest them again. */
const nobody = signal<{ apps: string; out: ReadonlySet<Dest> }>({ apps: "", out: new Set() });
const appsOf = (store: Store): string => [...new Set(store.decls.value.map((d) => d.appId))].sort().join(" ");
const outFor = (store: Store): ReadonlySet<Dest> => new Set<Dest>([...(nobody.value.apps === appsOf(store) ? nobody.value.out : []), ...without(store.installed.value), ...(store.mayWrite.value ? [] : ["task" as const])]);

interface Said { text: string; tone?: "bad"; /** What Enter does now stands after it. */ next?: boolean; /** The words may still arrive (they wait in Requests), so clearing them is the person's to do. */ clear?: boolean; /** Nothing here takes them: an app that does is one press away. */ get?: Dest }

/** What an answer means for the words in the box. `keep` false: they arrived, which Mini's own notice says (with Open), or the app that came to the front. */
export function readAnswer(to: Dest, r: SentIntent): { keep: boolean; said?: Said; none?: boolean } {
  if (r.ok) return { keep: false };
  switch (r.status) {
    case "cancelled": return { keep: true };
    case "pending": return { keep: true, said: { text: "Waiting for your yes in Requests. Your words stay here until you clear them.", clear: true } };
    case "none": return { keep: true, none: true, said: { text: to === "ask" ? NO_AGENT : "Your words are still here.", next: true, get: to } };
    case "denied": return { keep: true, said: { text: "That was not allowed, so nothing was sent. Your words are still here.", tone: "bad" } };
    default: return { keep: true, said: { text: `Couldn't send that${r.message ? `: ${r.message.replace(/\.$/, "")}` : ""}. Your words are still here.`, tone: "bad" } };
  }
}

/** Ask goes the way the Dashboard has always asked (the Agent opens itself when no chooser answers); the rest are plain hand-offs. */
async function deliver(store: Store, to: Dest, text: string, when?: When): Promise<{ keep: boolean; said?: Said; none?: boolean }> {
  try {
    if (to === "ask") {
      const how = await store.host.askAgent(text.trim(), undefined, true);
      // With no model the question waits in the Agent's box, where a model can be connected: say so, and it is not asked yet.
      const waits = (how === "intent" || how === "view") && store.agentModel.peek() !== true && (await store.loadAgentModel()) === false;
      if (how !== "cancelled" && !waits) store.noteSetup("asked");
      if (waits) return { keep: false, said: { text: "Your question is kept in the Agent. Connect a model there to send it." } };
      if (how === "view") return { keep: false };
      return readAnswer("ask", { ok: how === "intent", status: how === "intent" ? "ok" : how });
    }
    if (!store.host.sendIntent) return { keep: true, said: { text: "Open the Dashboard in Mini to send this on. Your words are still here.", tone: "bad" } };
    const r = await store.host.sendIntent(DEST[to].intent, dataFor(to, text, when));
    if (r.ok && r.handler) store.sent(r.handler.split("/")[0]);
    const kept = r.ok ? capturedFrom(to, text, r) : null;
    if (kept) store.captures.add(kept);
    return readAnswer(to, r);
  } catch (e) {
    const err = asDashError(e);
    if (to === "ask" && err.code === "not_found") return { keep: true, none: true, said: { text: NO_AGENT, next: true, get: "ask" } };
    if (to === "ask" && err.code === "request_denied") return { keep: true, said: { text: "The Agent request wasn’t approved.", tone: "bad" } };
    if (err.code === "handoff_unconfirmed") return { keep: true, said: { text: err.message, tone: "bad" } };
    return { keep: true, said: { text: to === "ask" ? "Couldn't reach the Agent. Try again." : "Mini didn't confirm that. Look in the app before you send it again.", tone: "bad" } };
  }
}

/** The box itself. `idle` is what stands under it while it is empty; `first` where a line goes when nothing says otherwise. */
export function Composer({ inst, preview, sample = "", first, label, placeholder, idle, class: cls }: { inst: Instance; preview?: boolean; /** What a preview shows in the box. */ sample?: string; first: Dest; label: string; placeholder: string; idle: (ask: (text: string) => void, busy: boolean) => ComponentChildren; class?: string }) {
  const store = useStore();
  const [text, setText] = useState(preview ? sample : "");
  const [last, setLast] = useState<Dest>(first);
  const [picked, setPicked] = useState<Dest | null>(null);
  const [pasted, setPasted] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLFormElement>(null);
  const live = useRef({ edits: 0, sending: false, on: true, timer: 0, save: 0, last: first });
  const ws = useRef(store.docWorkspace);

  // ---- kept while unsent
  const keep = (value: string, now = false) => {
    if (preview) return;
    const write = () => { live.current.save = 0; void store.kv.set(draftKey(inst.id), { text: value, last: live.current.last }, ws.current).catch(() => { /* it is still in the box */ }); };
    window.clearTimeout(live.current.save);
    if (now) write(); else live.current.save = window.setTimeout(write, SAVE_MS);
  };
  useEffect(() => {
    if (preview) return;
    live.current.on = true;
    void store.kv.get(draftKey(inst.id), ws.current).then((v) => {
      if (!live.current.on || !v || typeof v !== "object") return;
      const d = v as { text?: unknown; last?: unknown };
      if (isDest(d.last)) { live.current.last = d.last; setLast(d.last); }
      if (typeof d.text === "string" && d.text && live.current.edits === 0) setText(d.text);
    }).catch(() => { /* nothing kept */ });
    // A page that goes away writes what the pause between keys has not written yet.
    const flush = () => { if (live.current.save && box.current) keep(box.current.value, true); };
    window.addEventListener("pagehide", flush);
    return () => { live.current.on = false; flush(); window.clearTimeout(live.current.timer); window.removeEventListener("pagehide", flush); };
  }, [inst.id]);
  // What can go where depends on the apps that are here, so it is read again when one came or went.
  const decls = store.decls.value;
  useEffect(() => { if (!preview) void store.loadInstalled(); }, [store, decls]);
  // As many lines as it takes, up to the most its place allows (max-height, styles.css); past that it scrolls.
  const fit = () => { const el = box.current; if (!el) return; el.style.height = "auto"; if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`; };
  useLayoutEffect(fit, [text]);
  // A tile that has just come has its width only once the grid placed it.
  useLayoutEffect(() => { const h = requestAnimationFrame(fit); return () => cancelAnimationFrame(h); }, []);

  const out = outFor(store), blank = !text.trim();
  const guess = suggest(text, store.minute.value, last, out, pasted);
  const to = picked && !(picked === "task" && !store.mayWrite.value) ? picked : guess.to, when = whenIn(firstLine(text), store.minute.value);

  const tell = (s: Said | null, stay = false) => {
    window.clearTimeout(live.current.timer);
    setSaid(s);
    if (s && !stay) live.current.timer = window.setTimeout(() => setSaid(null), SAID_MS);
  };
  const change = (value: string) => {
    live.current.edits++;
    setText(value); keep(value);
    if (said) tell(null);
    if (!value.trim()) { setPicked(null); setPasted(false); }
  };
  const clear = () => { change(""); box.current?.focus(); };

  /** `typed`: what goes is what is in the box, so the box empties once it arrived. */
  const send = async (dest: Dest, words: string, typed: boolean) => {
    if (!words.trim() || preview || live.current.sending) return;
    const long = tooLong(dest, words);
    if (long) { tell({ text: long, tone: "bad" }, true); return; }
    live.current.sending = true; setBusy(true);
    const edit = live.current.edits;
    tell({ text: dest === "ask" ? "Asking the Agent…" : "Sending…" }, true);
    const r = await deliver(store, dest, words, whenIn(firstLine(words), store.minute.value));
    live.current.sending = false;
    if (r.none) { const o = outFor(store); nobody.value = { apps: appsOf(store), out: new Set([...o, dest]) }; if (live.current.on) setPicked(null); }
    if (!r.keep && typed) live.current.last = dest;
    // Sent: the box empties, unless something new was written in it meanwhile.
    const same = live.current.edits === edit;
    if (!r.keep && typed && same) keep("", true);
    if (!live.current.on) return;
    setBusy(false);
    if (!r.keep && typed) {
      setLast(dest); setPicked(null); setPasted(false);
      if (same) { if (form.current?.contains(document.activeElement)) box.current?.focus(); live.current.edits++; setText(""); }
    }
    tell(r.said ?? null, r.keep);
  };
  const now = () => box.current?.value ?? text;

  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      // The repeat of a held key never sends: a draft that came back needs a press of its own.
      if (!e.repeat) form.current?.requestSubmit?.();
      return;
    }
    // At the end of the text the Down key has nowhere to go: it moves on to the next place.
    if (e.key === "ArrowDown" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !blank) {
      const el = e.currentTarget as HTMLTextAreaElement;
      if (el.selectionStart !== el.value.length || el.selectionEnd !== el.value.length) return;
      e.preventDefault();
      const dests = destsFor(store);
      setPicked(dests[(dests.indexOf(to) + 1) % dests.length]);
    }
  };
  const hintId = `cap-${inst.id}`;
  const hint = `Enter ${DEST[to].enter}${to === "event" ? (when ? ` on ${when.said}` : ", and you pick the day there") : when && to === "task" ? `, due ${when.said.split(",").slice(0, 2).join(",")}` : ""}`;

  return (
    <form class={`composer${cls ? ` ${cls}` : ""}`} ref={form} data-blank={blank ? "" : undefined} inert={preview || undefined}
      onSubmit={(e) => { e.preventDefault(); const words = now(); void send(picked && to === picked ? picked : suggest(words, store.minute.value, live.current.last, outFor(store), pasted).to, words, true); }}>
      <textarea ref={box} name="question" rows={1} class="c-in cap-in" value={text} placeholder={placeholder} aria-label={label} aria-describedby={blank ? undefined : hintId}
        onInput={(e) => change(e.currentTarget.value)} onKeyDown={onKey} onPaste={(e) => { if (!now().trim() && isLong(e.clipboardData?.getData("text/plain") ?? "")) setPasted(true); }} />
      <div class="c-bar">
        {blank ? !said && idle((t) => void send("ask", t, false), busy) : (
          <fieldset class="cap-to" aria-label="Where it goes">
            {destsFor(store).map((d) => (
              <Button key={d} size="sm" icon={DEST[d].icon} kind={d === to ? "primary" : undefined} label={d === to ? `${DEST[d].label}, what Enter does` : DEST[d].label} onClick={() => void send(d, now(), true)}>
                {DEST[d].label}{d === to && <span class="cap-enter" aria-hidden="true">↵</span>}
              </Button>
            ))}
          </fieldset>
        )}
        <span class={`g-status cap-said${said?.tone === "bad" ? " is-bad" : ""}`} id={hintId} {...(preview ? {} : { role: "status", "aria-live": "polite" as const })}>{said && !said.next ? said.text : blank ? said?.text : said ? <><span class="cap-none">{said.text}</span> <span>{hint}</span></> : <><span>{hint}</span><span class="cap-key" title="With the cursor at the end, the Down key goes to the next place"> · ↓ for another</span></>}</span>
        {said?.get && <GetApp store={store} to={said.get} />}
        {said?.clear && <Button size="sm" kind="ghost" onClick={clear}>Clear</Button>}
      </div>
    </form>
  );
}

/** Nothing here took it: the app that does, one press away. When that app is here after all (paused, say), the Library itself. */
function GetApp({ store, to }: { store: Store; to: Dest }) {
  const { app, name } = TAKES[to], here = store.installed.value?.includes(app);
  return <Button size="sm" kind="ghost" onClick={() => store.open({ app: "core", view: "library", params: here ? undefined : { tab: "apps", show: app } })}>{here ? "Open Library" : `Get ${name}`}</Button>;
}

/**
 * Under the empty box, once something was written down today: the last three, each opening where it went. They take the place of
 * `other`, what stands there on a day with nothing written down, so the box never grows.
 */
export function Lately({ preview, other }: { preview?: boolean; other: ComponentChildren }) {
  const store = useStore();
  const list = preview ? [] : store.captures.list;
  useEffect(() => { if (!preview) void store.captures.load(); }, [preview, store.docWorkspace]);
  if (!list.length || !pinShown()) return <>{other}</>;
  const appOf = (id: string) => store.pins.appName(id) ?? "its app";
  return (
    <div class="late" role="group" aria-label="Written down today">
      <span class="late-w">Today</span>
      {list.map((c) => (
        <button type="button" key={`${c.app} ${c.id ?? c.title}`} class="late-i" title={`${c.title}. Open in ${appOf(c.app)}`} aria-label={`Open ${c.title}, a ${c.to} in ${appOf(c.app)}`} onClick={() => store.open(captureOpens(c))}>
          <Icon name={DEST[c.to].icon} size={13} /><span>{c.title}</span>
        </button>
      ))}
      <IconButton icon="x" size={12} label="Clear this list. What you wrote stays where it went." onClick={() => store.captures.clear()} />
    </div>
  );
}

/** The tile: the box on its own, for a dashboard without the greeting. */
export function Capture({ inst, preview }: { inst: Instance; preview?: boolean }) {
  return (
    <Composer inst={inst} preview={preview} sample={SAMPLE} first="note" class="cap-tile" label="Write it down" placeholder="Type or paste anything…"
      idle={() => <Lately preview={preview} other={<span class="cap-idle"><Icon name="note" size={13} /><Icon name="check" size={13} /><Icon name="cal" size={13} /><Icon name="agent" size={13} /><span>A note, a task, an event or a question</span></span>} />} />
  );
}
