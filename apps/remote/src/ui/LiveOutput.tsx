import { Chip, Icon } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AGENT_APP_ID, actionProvided, isObj, notHere } from "../model";
import { PICTURE_KEEP } from "../photo";
import { TERM_KEYS, keyInput, type TermKey } from "../termkeys";
import { isLong } from "@mini/sdk/write-down";
import { keepsIn } from "../keep";
import { KeepRow, KeepSaid, KeepSlot, useKeep } from "./KeepAs";
import { PhotoButton, PhotoSaid, usePhotoSend } from "./SendPhoto";
import { useHoldFocus } from "./bits";
import { useNoFiles } from "./fileDrop";
import type { RemoteCtl } from "./state";
import { useKept } from "./kept";

/** The action that hands words to the Agent. */
const ASK = "agent.ask.v1";

/** Whether a prompt sent from here makes the desktop show (and keep showing) its chat. A per-device convenience. */
export const FOLLOW_PROMPTS_KEY = "mini.remote.followPrompts";
const readFollow = () => { try { return globalThis.localStorage?.getItem(FOLLOW_PROMPTS_KEY) !== "0"; } catch { return true; } };
const saveFollow = (on: boolean) => { try { globalThis.localStorage?.setItem(FOLLOW_PROMPTS_KEY, on ? "1" : "0"); } catch { /* blocked */ } };

// The command's progress in plain words; other states say nothing rather than show a raw word.
const LIFECYCLE_WORDS: Record<string, string> = { sending: "Sending…", completed: "Done", failed: "Didn't go through" };

/** Something is there to send to: the Agent, a session, or (from a phone) an app on the computer that takes pictures or what is written down. */
export const canSend = (ctl: RemoteCtl): boolean =>
  ctl.snapshot.apps.some((a) => a.id === AGENT_APP_ID) || ctl.snapshot.sessions.some((s) => s.kind === "terminal") || (ctl.via !== "mini" && (actionProvided(ctl.snapshot, PICTURE_KEEP) || keepsIn(ctl.snapshot).length > 0));

/** How long a press of Paste waits before it says what else to do. */
const PASTE_WAIT_MS = 1200;

export function LiveOutput({ ctl }: { ctl: RemoteCtl }) {
  const sessions = [
    ...ctl.snapshot.sessions.filter(
      (s) => s.kind === "terminal" || s.appId === "dev.mini.agent",
    ),
    ...ctl.snapshot.agentRuns.flatMap((r) => {
      const id = r.conversationId;
      if (!id || ctl.snapshot.sessions.some((s) => s.id === id)) return [];
      return [
        {
          id,
          appId: "dev.mini.agent",
          kind: "agent",
          title: r.title,
          status: r.status,
          startedAt: r.startedAt ?? 0,
          preview: r.preview,
        },
      ];
    }),
  ];
  const [target, setTarget] = useKept("prompt:to", "");
  const [text, setText] = useKept("prompt", "");
  const [armed, setArmed] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [follow, setFollowState] = useState(readFollow);
  const setFollow = (on: boolean) => { ctl.haptic(); saveFollow(on); setFollowState(on); };
  const chosen = sessions.find((s) => s.id === target);
  // On the computer Remote controls there is no other desktop to send to, so the words leave it out.
  const here = ctl.via === "mini" && ctl.target?.source !== "relay";
  const terminal = chosen?.kind === "terminal";
  // A photo goes from a phone to Pictures on the computer; there is nothing to send across on the computer itself.
  const photo = usePhotoSend(ctl);
  const photos = ctl.via !== "mini" && ctl.snapshot.apps.length > 0 && actionProvided(ctl.snapshot, PICTURE_KEEP);
  // On a paired phone the words need not go to the Agent: they can be kept as a note, a task or an event (KeepAs.tsx).
  const keeper = useKeep(ctl);
  const [pasted, setPasted] = useState(false);
  const keeps = ctl.via !== "mini" && !terminal && keepsIn(ctl.snapshot).length > 0;
  const asks = ctl.snapshot.apps.some((a) => a.actions?.some((x) => x.id === ASK));
  const blank = !text.trim();
  const box = useRef<HTMLTextAreaElement>(null);
  useNoFiles(box, setStatus, terminal);
  // "Note" goes with the words it kept, and "Undo" with its press: the keyboard stays in this section.
  const section = useRef<HTMLElement>(null);
  useHoldFocus(section);
  // The box is one line until there is more in it.
  useLayoutEffect(() => { const el = box.current; if (!el || !keeps) return; el.style.height = "auto"; if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`; }, [text, keeps]);
  const write = (v: string, whole = false) => {
    setText(v);
    if (keeper.said) keeper.hush();
    if (!v.trim()) { setPasted(false); keeper.setSlot(null); } else if (whole) setPasted(isLong(v));
  };
  /** What was sent goes from the box. What was typed since stays. */
  const gone = (sent: string) => setText((now) => (now === sent ? "" : now));
  const clear = () => { gone(text); setPasted(false); setStatus(""); };
  // The chat this view keeps talking to: the one picked, or the one the last prompt started (not listed yet).
  const conversationId = terminal ? undefined : chosen?.id ?? (target || undefined);
  // The "Send to" picker only shows when there is a choice; with none, prompts start a new agent chat.
  const hasChoice = sessions.length > 0 || (!!target && !chosen);
  const send = async () => {
    if (!text.trim() || busy) return;
    // Nobody to ask: said once, under the box, with the words kept. Sent anyway, it would come back as three messages.
    if (!terminal && !actionProvided(ctl.snapshot, ASK)) { setStatus(notHere(ASK, here)); return; }
    setBusy(true);
    setStatus(here ? "Sending…" : "Sending to your desktop…");
    if (!terminal && follow) {
      // Following: the desktop brings Agent forward on this chat now (a new chat is opened there as soon as it starts).
      void ctl.send({ op: "focus_app", appId: AGENT_APP_ID, viewId: "main", openIfClosed: true, ...(conversationId ? { params: { conversationId, source: "remote" } } : {}) }, "remote-prompt:follow");
    }
    const result = await ctl.send(
      terminal
        ? { op: "invoke_action", action: "terminal.input.v1", input: { sessionId: chosen.id, data: text, appendNewline: true } }
        : { op: "invoke_action", action: ASK, input: { prompt: text, ...(conversationId ? { conversationId } : {}) }, follow },
      "remote-prompt",
    );
    setBusy(false);
    // Following: the next prompt goes on in the chat this one started or continued.
    const started = !terminal && result.ok && isObj(result.output) && typeof result.output.conversationId === "string" ? result.output.conversationId : "";
    if (follow && started) setTarget(started);
    setStatus(
      result.ok
        ? result.status === "pending"
          ? "Accepted, waiting for approval"
          : here ? "Done" : "Completed on your desktop"
        : (result.error?.message ?? "Command failed"),
    );
    if (result.ok) gone(text);
  };
  const pressKey = async (key: TermKey) => {
    if (!chosen || busy) return;
    // Ctrl-D ends an idle shell, so it asks for a second tap before it goes.
    if (key.id === "ctrl-d" && armed !== key.id) {
      setArmed(key.id);
      setStatus(here ? "Press Ctrl-D again to end the shell." : "Tap Ctrl-D again to end the shell on your desktop.");
      return;
    }
    setArmed("");
    ctl.haptic();
    const result = await ctl.send({ op: "invoke_action", action: "terminal.input.v1", input: keyInput(chosen.id, key) }, `term-key:${key.id}`);
    setStatus(result.ok ? (result.status === "pending" ? "Accepted, waiting for approval" : here ? `Pressed ${key.label}` : `Pressed ${key.label} on your desktop`) : (result.error?.message ?? "Command failed"));
  };
  const picker = hasChoice && (
    <label class="field">
      {keeps ? "Questions and commands go to" : "Send to"}
      <select
        aria-label={keeps ? "Questions and commands go to" : "Send to"}
        value={target}
        onChange={(e) => { setTarget(e.currentTarget.value); setArmed(""); }}
      >
        <option value="">New agent chat</option>
        {target && !chosen && <option value={target}>This agent chat</option>}
        {sessions.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title} · {s.kind === "terminal" ? "Terminal" : "Agent chat"}
          </option>
        ))}
      </select>
    </label>
  );
  const followChip = (
    <Chip
      class="lo-follow"
      pressed={follow}
      title={here ? (follow ? "Mini shows the chat you prompt. Press to stop" : "Prompts run without switching what you see. Press to show the chat")
        : follow ? "Following: your desktop shows the chat you prompt. Tap to stop" : "Not following: prompts run without switching your desktop. Tap to follow"}
      onClick={() => setFollow(!follow)}
    >{here ? "Show the chat" : follow ? "Following on desktop" : "Follow on desktop"}</Chip>
  );
  // A phone paired on the same network reads this page over plain http, where the browser lets no page read the clipboard.
  const mayPaste = !!globalThis.navigator?.clipboard?.readText;
  const off = busy || ctl.snapshot.hostOnline === false;
  return (
    <section ref={section} class="deck-sec" aria-labelledby="send-h">
      <header class="sec-head"><Icon name={keeps ? "edit" : "send"} size={14} /><h2 id="send-h">{keeps ? "Write it down" : !here ? "Send to your desktop" : hasChoice ? "Send to the Agent or a terminal" : "Ask the Agent"}</h2></header>
      {!keeps && picker}
      {chosen?.preview && (
        <section aria-label="Recent session output">
          <pre class="lo-out">{chosen.preview}</pre>
        </section>
      )}
      {terminal && (
        <div class="row-btns term-keys">
          {TERM_KEYS.map((k) => (
            <button type="button" key={k.id} class="tb-btn term-key" title={k.title} aria-label={k.title} disabled={busy || ctl.snapshot.hostOnline === false} onClick={() => void pressKey(k)}>{k.label}</button>
          ))}
        </div>
      )}
      {!keeps && !terminal && followChip}
      <label class="field">
        {chosen?.kind === "terminal"
          ? "Command to run in this terminal"
          : keeps ? <span class="sr-only">A note, a task, an event or a question for your computer</span> : "What do you want done?"}
        <textarea
          ref={box}
          class={keeps ? "keep-in" : undefined}
          rows={keeps ? 1 : 3}
          value={text}
          onInput={(e) => write(e.currentTarget.value)}
          onPaste={(e) => { if (blank && isLong(e.clipboardData?.getData("text/plain") ?? "")) setPasted(true); }}
          placeholder={keeps ? "A note, a task, an event, a question" : terminal ? undefined : "Type it, or paste a text or a link"}
        />
      </label>
      {keeps && !blank && <KeepRow ctl={ctl} keeper={keeper} text={text} pasted={pasted} ask={asks} off={off} onKept={clear} onAsk={() => void send()} />}
      {keeps && !blank && <KeepSlot keeper={keeper} text={text} off={off} onKept={clear} />}
      {!(keeps && (!blank || (!mayPaste && !photos))) && <div class="row-btns">
        {(mayPaste || !keeps) && <button
          type="button"
          class="tb-btn"
          onClick={() => {
            const byHand = (why = "") => { setStatus(`${why}Paste from your clipboard into the message field.`); if (here) box.current?.focus(); };
            if (!mayPaste) { byHand(); return; }
            setStatus("");
            // A phone may still be asking the person: say the other way, and take the words if they come.
            const slow = setTimeout(byHand, PASTE_WAIT_MS);
            void navigator.clipboard
              .readText()
              // Beside what is typed already, where the keyboard is, never in place of it.
              .then((v) => {
                // Nothing on it, or a window that does not hand it over (Linux says no words then too).
                if (!v) { byHand("No text came. "); return; }
                setStatus("");
                const el = box.current, now = el?.value ?? "", at = el?.selectionStart ?? now.length, end = el?.selectionEnd ?? at;
                if (now.trim()) write(now.slice(0, at) + v + now.slice(end)); else write(v, true);
              })
              .catch(() => byHand())
              .finally(() => clearTimeout(slow));
          }}
        >
          {keeps ? "Paste" : "Paste clipboard"}
        </button>}
        {photos && <PhotoButton photo={photo} disabled={ctl.snapshot.hostOnline === false} />}
        {!keeps && <button
          type="button"
          class="big-btn"
          disabled={off || blank}
          onClick={() => void send()}
        >
          {busy
            ? "Running…"
            : chosen?.kind === "terminal"
              ? "Run command"
              : here ? "Send" : "Send to desktop"}
        </button>}
      </div>}
      {keeps && picker}
      {keeps && asks && !blank && followChip}
      {busy && ctl.source.cancel && (
        <button
          type="button"
          class="tb-btn"
          onClick={() =>
            void ctl.source
              .cancel?.()
              .then((r) => setStatus(r.error?.message ?? "Cancelled"))
          }
        >
          Cancel
        </button>
      )}
      <p role="status">
        {(busy && LIFECYCLE_WORDS[ctl.commandLifecycle]) || status}
      </p>
      {keeps && <KeepSaid keeper={keeper} />}
      {photos && <PhotoSaid ctl={ctl} photo={photo} />}
    </section>
  );
}
