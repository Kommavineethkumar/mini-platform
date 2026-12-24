import { Chip, Icon } from "@mini/kit";
import { useState } from "preact/hooks";
import { AGENT_APP_ID, actionProvided, isObj } from "../model";
import { PICTURE_KEEP } from "../photo";
import { TERM_KEYS, keyInput, type TermKey } from "../termkeys";
import { PhotoButton, PhotoSaid, usePhotoSend } from "./SendPhoto";
import type { RemoteCtl } from "./state";

/** Whether a prompt sent from here makes the desktop show (and keep showing) its chat. A per-device convenience. */
export const FOLLOW_PROMPTS_KEY = "mini.remote.followPrompts";
const readFollow = () => { try { return globalThis.localStorage?.getItem(FOLLOW_PROMPTS_KEY) !== "0"; } catch { return true; } };
const saveFollow = (on: boolean) => { try { globalThis.localStorage?.setItem(FOLLOW_PROMPTS_KEY, on ? "1" : "0"); } catch { /* blocked */ } };

// The command's progress in plain words; other states say nothing rather than show a raw word.
const LIFECYCLE_WORDS: Record<string, string> = { sending: "Sending…", completed: "Done", failed: "Didn't go through" };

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
  const [target, setTarget] = useState("");
  const [text, setText] = useState("");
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
  // The chat this view keeps talking to: the one picked, or the one the last prompt started (not listed yet).
  const conversationId = terminal ? undefined : chosen?.id ?? (target || undefined);
  // The "Send to" picker only shows when there is a choice; with none, prompts start a new agent chat.
  const hasChoice = sessions.length > 0 || (!!target && !chosen);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setStatus(here ? "Sending…" : "Sending to your desktop…");
    if (!terminal && follow) {
      // Following: the desktop brings Agent forward on this chat now (a new chat is opened there as soon as it starts).
      void ctl.send({ op: "focus_app", appId: AGENT_APP_ID, viewId: "main", openIfClosed: true, ...(conversationId ? { params: { conversationId, source: "remote" } } : {}) }, "remote-prompt:follow");
    }
    const result = await ctl.send(
      terminal
        ? { op: "invoke_action", action: "terminal.input.v1", input: { sessionId: chosen.id, data: text, appendNewline: true } }
        : { op: "invoke_action", action: "agent.ask.v1", input: { prompt: text, ...(conversationId ? { conversationId } : {}) }, follow },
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
    if (result.ok) setText("");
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
  return (
    <section class="deck-sec" aria-labelledby="send-h">
      <header class="sec-head"><Icon name="upload" size={14} /><h2 id="send-h">{here ? "Send a prompt or command" : "Send to your desktop"}</h2></header>
      {hasChoice && (
        <label class="field">
          Send to
          <select
            aria-label="Send to"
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
      )}
      {chosen?.preview && (
        <section aria-label="Recent session output">
          <pre
            style={{
              maxHeight: 220,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              fontSize: "var(--fs-sm)",
            }}
          >
            {chosen.preview}
          </pre>
        </section>
      )}
      {terminal && (
        <div class="row-btns term-keys">
          {TERM_KEYS.map((k) => (
            <button type="button" key={k.id} class="tb-btn term-key" title={k.title} aria-label={k.title} disabled={busy || ctl.snapshot.hostOnline === false} onClick={() => void pressKey(k)}>{k.label}</button>
          ))}
        </div>
      )}
      {!terminal && (
        <Chip
          class="lo-follow"
          pressed={follow}
          title={here ? (follow ? "Mini shows the chat you prompt. Press to stop" : "Prompts run without switching what you see. Press to show the chat")
            : follow ? "Following: your desktop shows the chat you prompt. Tap to stop" : "Not following: prompts run without switching your desktop. Tap to follow"}
          onClick={() => setFollow(!follow)}
        >{here ? "Show the chat" : follow ? "Following on desktop" : "Follow on desktop"}</Chip>
      )}
      <label class="field">
        {chosen?.kind === "terminal"
          ? "Command to run in this terminal"
          : "Prompt, clipboard snippet or URL"}
        <textarea
          rows={3}
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          placeholder="Send a prompt, paste a snippet, or share a URL"
        />
      </label>
      <div class="row-btns">
        <button
          type="button"
          class="tb-btn"
          onClick={() => {
            void navigator.clipboard
              .readText()
              .then(setText)
              .catch(() =>
                setStatus("Paste from your clipboard into the message field."),
              );
          }}
        >
          Paste clipboard
        </button>
        {photos && <PhotoButton photo={photo} disabled={ctl.snapshot.hostOnline === false} />}
        <button
          type="button"
          class="big-btn"
          disabled={busy || !text.trim() || ctl.snapshot.hostOnline === false}
          onClick={() => void send()}
        >
          {busy
            ? "Running…"
            : chosen?.kind === "terminal"
              ? "Run command"
              : here ? "Send" : "Send to desktop"}
        </button>
      </div>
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
      {photos && <PhotoSaid ctl={ctl} photo={photo} />}
    </section>
  );
}
