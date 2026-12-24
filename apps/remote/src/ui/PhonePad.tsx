// The pad an app on the computer puts here (`mini.phone`): what it steers, where it is, Back and Next at thumb size, the person's own
// notes and a few buttons. Presenting is the first use: the slide on the wall, the notes in the hand. Only on a paired phone, only
// while the app shows it, and it only names the button that was pressed. The pure part is ../phonepad.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { RemoteCommandResult } from "../protocol";
import type { PadDigest, PadWire } from "../phonepad";
import { newCmdId } from "../runcard";

export interface PhonePadProps {
  /** What the computer publishes; null while no app shows a pad. */
  digest: PadDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: PadWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

/** Keep the phone's screen on while a pad shows, where the browser can: a dark phone is no use in the middle of a talk. */
function useAwake(on: boolean): void {
  useEffect(() => {
    const lock = (globalThis.navigator as { wakeLock?: { request(kind: "screen"): Promise<{ release(): Promise<void> }> } } | undefined)?.wakeLock;
    if (!on || !lock) return;
    let held: { release(): Promise<void> } | null = null, gone = false;
    // The browser lets go of it whenever the page is hidden, so it is asked for again on the way back.
    const take = () => {
      if (gone || document.visibilityState !== "visible") return;
      lock.request("screen").then((l) => { if (gone) void l.release().catch(() => {}); else held = l; }, () => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => { gone = true; document.removeEventListener("visibilitychange", take); void held?.release().catch(() => {}); };
  }, [on]);
}

export function PhonePad({ digest, online, send, haptic, newId = newCmdId }: PhonePadProps) {
  const [note, setNote] = useState("");
  const latest = useRef("");
  const words = useRef<HTMLElement>(null);
  const place = digest ? `${digest.id}/${digest.pad.step?.at ?? digest.pad.line ?? ""}` : "";
  // A new slide's notes start at their top.
  useEffect(() => { if (words.current) words.current.scrollTop = 0; }, [place]);
  useEffect(() => { setNote(""); }, [digest?.id]);
  useAwake(!!digest);
  if (!digest) return null;
  const { pad, id, app } = digest;
  const press = (what: string) => {
    if (!online) return;
    haptic?.();
    const cmd = newId();
    latest.current = cmd;
    const say = (text: string) => { if (latest.current === cmd) setNote(text); };
    void send({ phonepad: 1, pad: id, press: what, cmd }).then(
      (r) => say(r.ok ? "" : r.error?.message ?? "Your computer did not take that."),
      () => say("Your computer did not take that. Try again."),
    );
  };
  const steps = pad.back !== undefined || pad.next !== undefined;
  return (
    <section class="deck-sec pp" aria-label={app ? `${app}: ${pad.title}` : pad.title}>
      <div class="pp-head">
        <span class="pp-app">{app}</span>
        {pad.step && <span class="pp-at num">{pad.step.at} of {pad.step.of}</span>}
      </div>
      <strong class="pp-title">{pad.line ?? pad.title}</strong>
      {pad.line && <span class="pp-of">{pad.title}</span>}
      {pad.notes && <section ref={words} class="pp-notes" aria-label="Your notes">{pad.notes}</section>}
      {steps && (
        <div class="pp-steps">
          <button type="button" class="tb-btn pp-step" disabled={!online || !pad.back} onClick={() => press("back")}><Icon name="left" size={18} />Back</button>
          <button type="button" class="tb-btn pp-step pp-next" disabled={!online || !pad.next} onClick={() => press("next")}>Next<Icon name="right" size={18} /></button>
        </div>
      )}
      {pad.buttons && (
        <div class="pp-acts">
          {pad.buttons.map((b) => (
            <button key={b.id} type="button" class={`tb-btn${b.on ? " on" : ""}`} aria-pressed={b.on} disabled={!online} onClick={() => press(b.id)}>{b.label}</button>
          ))}
        </div>
      )}
      <p class="pp-said" role="status">{online ? note : "Waiting for your computer."}</p>
    </section>
  );
}
