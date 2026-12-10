// Say it, land it (labs.sayland; docs/design/mini-vision/mobile.html#say-it-land-it): the phone's Capture tab. The person
// speaks (only where this phone recognises speech itself) or types a thought; the chips show what Mini understood, and an
// amber chip is something it is unsure of, which must be chosen before "Send to the Mac" wakes up. Offline, the capture
// waits on this phone and says so. The pure part is ../sayland.ts; the queue is ./sayLandQueue.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { landing, openChips, queueLine, settle, understand, whyLine, type SaySettled } from "../sayland";
import type { SayLand } from "./sayLandQueue";
import { listen, recognizer, speechKind, type SpeechKind } from "./speech";

export interface CaptureProps {
  land: SayLand;
  /** A short notice (the remote's own toast line). */
  say(text: string, kind?: "ok" | "err" | "info"): void;
  haptic?(): void;
  /** Tests pin the clock and the speech engine. */
  now?: () => Date;
  speech?: unknown;
}

const MAC = "the Mac";

export function Capture({ land, say, haptic, now = () => new Date(), speech = globalThis }: CaptureProps) {
  const lang = (globalThis.navigator?.language || "en-US").slice(0, 35);
  const [kind, setKind] = useState<SpeechKind>("typing");
  const [text, setText] = useState("");
  const [alts, setAlts] = useState<string[]>([]);
  const [settled, setSettled] = useState<SaySettled>({});
  const [picking, setPicking] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    let live = true;
    void speechKind(speech, lang).then((k) => { if (live) setKind(k); });
    return () => { live = false; stop.current?.(); };
  }, [speech, lang]);

  const u = useMemo(() => understand({ text, alts }, land.digest, now(), settled), [text, alts, land.digest, settled]);
  const open = openChips(u);
  const l = landing(u);
  const active = picking ?? open[0] ?? null;
  const chip = active === null ? null : u.chips[active];

  const edit = (v: string) => { setText(v); setAlts([]); setSettled((s) => ({ ...s, heard: undefined })); setPicking(null); };
  const mic = () => {
    haptic?.();
    if (listening) { stop.current?.(); return; }
    const C = recognizer(speech);
    if (!C) { setKind("typing"); return; }
    setListening(true);
    setAlts([]);
    setSettled({});
    setPicking(null);
    stop.current = listen(C, lang, {
      heard: (h) => { setText(h.text); if (h.final) setAlts(h.alts); },
      end: (error) => { setListening(false); stop.current = null; if (error) say(error, "info"); },
    });
  };
  const choose = (i: number, j: number) => {
    const c = u.chips[i];
    if (!c) return;
    haptic?.();
    setSettled((s) => settle(s, c, j));
    setPicking(null);
  };
  const send = () => {
    if (!l) return;
    haptic?.();
    const x = land.add(l);
    say(land.online && land.on ? `Sending to ${MAC}: it lands in ${x.roomName}.` : `Saved on this phone. It lands in ${x.roomName} when ${MAC} is reachable.`, land.online && land.on ? "ok" : "info");
    setText(""); setAlts([]); setSettled({}); setPicking(null);
  };

  const shown = [...land.queue].reverse().slice(0, 8);
  return (
    <section class="sl" aria-label="Say it, land it">
      <div class="sl-row">
        <span class="sl-tag">{kind === "device" ? "Speech: on this phone" : "Typing (your keyboard's mic works too)"}</span>
        <span class={`sl-tag${land.online ? " ok" : " wait"}`}>{land.online ? "online" : "offline: captures wait here"}</span>
      </div>
      {!land.on && (
        <p class="sl-note">Say it, land it is off on {MAC}, or {MAC} has not been reached yet. Turn it on in Settings › Labs there; until then what you capture waits on this phone.</p>
      )}
      <label class="sl-heard">
        <span class="sl-lbl">{kind === "device" ? "Heard" : "Your thought"}</span>
        <textarea rows={3} maxLength={400} value={text} placeholder="Add to the weekly plan: review the contrast on Friday" onInput={(e) => edit((e.currentTarget as HTMLTextAreaElement).value)} />
      </label>
      {kind === "device" && (
        <button type="button" class={`tb-btn sl-mic${listening ? " on" : ""}`} aria-pressed={listening} aria-label={listening ? "Stop listening and review" : "Start listening"} onClick={mic}>
          <Icon name="mic" size={16} />{listening ? "Done" : "Speak"}
        </button>
      )}
      {u.text && (
        <fieldset class="sl-chips" aria-label="What Mini understood">
          {u.chips.map((c, i) => {
            const done = c.pick >= 0;
            const label = `${c.name}: ${done ? (c.choices[c.pick]?.label ?? "") : "choose"}`;
            if (c.choices.length < 2) return <span key={c.key} class="sl-chip ok">{label}</span>;
            return (
              <button key={c.key} type="button" class={`sl-chip${done ? " ok" : " unsure"}${active === i ? " on" : ""}`} aria-expanded={active === i} aria-label={`${label}. Press to ${done ? "change" : "choose"}`} onClick={() => setPicking(active === i ? -1 : i)}>
                {label}
              </button>
            );
          })}
        </fieldset>
      )}
      {u.text && chip && active !== null && active >= 0 && (
        <fieldset class="sl-pick" aria-label={`Choose ${chip.name.toLowerCase()}`}>
          {chip.choices.map((c, j) => (
            <button key={c.value || "here"} type="button" class={`sl-chip${chip.pick === j ? " on" : ""}`} aria-pressed={chip.pick === j} onClick={() => choose(active, j)}>{c.label}</button>
          ))}
        </fieldset>
      )}
      <p class="sl-why" aria-live="polite">{whyLine(u)}</p>
      <button type="button" class="tb-btn on sl-send" disabled={!l} onClick={send}>Send to the Mac</button>
      {shown.length > 0 && (
        <>
          <h2 class="m-h">Captured</h2>
          <ul class="sl-queue" aria-label="Captured from this phone">
            {shown.map((x) => {
              const settledRow = x.state === "landed" || x.state === "held" || x.state === "undone";
              return (
                <li key={x.id} class={`sl-item st-${x.state}`}>
                  <span class="sl-line">“{x.line}”</span>
                  <span class="sl-state">{queueLine(x, MAC)}{x.state === "waiting" && x.reason ? ` ${x.reason}` : ""}</span>
                  <span class="sl-acts">
                    {(x.state === "waiting" || x.state === "sent" || x.state === "parked" || x.state === "landed") && (
                      <button type="button" class="tb-btn sm" onClick={() => void land.undo(x.id)} aria-label={`Undo “${x.line}”`}>Undo</button>
                    )}
                    {settledRow && <button type="button" class="tb-btn sm" onClick={() => land.clear(x.id)} aria-label={`Clear “${x.line}” from this list`}>Clear</button>}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
