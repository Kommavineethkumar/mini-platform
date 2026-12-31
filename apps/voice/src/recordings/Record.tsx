// The recorder on top of the library: one press to record, and while it goes on the sound, the time and the words as they are written.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Icon, reducedMotion, Spinner } from "@mini/kit";
import type { VoiceView } from "../ui/useVoice";
import { clock, MAX_MS, nameOf, spokenClock, textState } from "./model";
import { readSignal, type RecState } from "./service";
import type { Recordings } from "./useRecordings";
import { textOf } from "./timing";

const SAYS: Record<RecState["why"], string> = {
  "": "", talking: "Paused, because you talked to Mini.", hidden: "Paused, because Mini went to the background. It never listens where you cannot see it.",
  taken: "You took Voice's microphone away, so it stopped. What was recorded before is kept.", mic: "The microphone stopped.", long: "That is as long as one recording may be: two hours.", full: "", store: "",
};

/** The last few seconds of sound, moving to the left. Drawn on a canvas, so a long recording costs what a short one does. */
function LiveWave({ v, on }: { v: VoiceView; on: boolean }) {
  const el = useRef<HTMLCanvasElement>(null), past = useRef<number[]>([]);
  useEffect(() => {
    const c = el.current, g = c?.getContext?.("2d");
    if (!c || !g) return;
    const draw = () => {
      const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1, gap = 5;
      if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
      if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.strokeStyle = getComputedStyle(c).color; g.lineWidth = 2.5; g.lineCap = "round";
      const n = Math.floor(w / gap);
      for (let i = 0; i < n; i++) {
        const level = past.current[past.current.length - n + i] ?? 0, half = Math.max(1, Math.min(1, Math.sqrt(level) * 1.9) * (h / 2 - 2));
        g.globalAlpha = 0.25 + 0.75 * (i / n);
        g.beginPath(); g.moveTo(i * gap + gap / 2, h / 2 - half); g.lineTo(i * gap + gap / 2, h / 2 + half); g.stroke();
      }
    };
    draw();
    if (!on) return;
    const t = setInterval(() => { past.current = [...past.current.slice(-400), readSignal(v.recording?.current)?.level ?? 0]; draw(); }, reducedMotion() ? 500 : 80);
    return () => clearInterval(t);
  }, [on]);
  return <canvas ref={el} class="rc-live" aria-hidden="true" />;
}

function Clock({ v, now }: { v: VoiceView; now: RecState }) {
  const [ms, setMs] = useState(now.ms);
  useEffect(() => {
    setMs(now.ms);
    if (now.phase !== "recording") return;
    const t = setInterval(() => { const s = readSignal(v.recording?.current); if (s?.phase === "recording") setMs(s.ms); }, 250);
    return () => clearInterval(t);
  }, [now.phase, now.ms]);
  return <span class="rc-time num" role="timer" aria-label={spokenClock(ms)}>{clock(ms)}{ms > MAX_MS - 10 * 60_000 && <span class="sub"> of {clock(MAX_MS)}</span>}</span>;
}

/** `sentTo`: who turns the sound into text; "" when it stays on this computer, null when nobody can yet. */
export function RecordCard({ v, rec, sentTo, first, onOpen }: { v: VoiceView; rec: Recordings; sentTo: string | null; /** There is no recording yet. */ first: boolean; onOpen: (id: string) => void }) {
  const { now } = rec, [busy, setBusy] = useState(false), card = useRef<HTMLElement>(null);
  const press = async (op: string) => {
    if (busy) return;
    setBusy(true);
    const id = now.id, ok = await rec.ask(op);
    setBusy(false);
    if (!ok) mini.ui.toastError("Voice did not answer. Try again in a moment.");
    // When the end of it was lost, or all of it, that is said here, above the list it is in.
    else if (op === "stop" && id && !(typeof ok === "object" && (ok.why || ok.problem))) onOpen(id);
  };
  const live = now.phase !== "off";
  // The button that was pressed goes, and the keyboard goes to the one in its place.
  const shown = useRef(false);
  useEffect(() => { if (!shown.current) { shown.current = true; return; } if (document.activeElement === document.body || !document.activeElement) card.current?.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true }); }, [now.phase]);
  if (!live) {
    return (
      <section ref={card} class="vcard rc-record" aria-label="Record" data-first-one={first ? "" : undefined}>
        <button type="button" class="rc-go" data-first aria-label="Record" disabled={busy || v.status.state !== "up"} onClick={() => void press("start")}><span /></button>
        <div class="grow">
          <h2 class="title">{first ? "Record a thought, a talk or a meeting" : "New recording"}</h2>
          <p class="sub">{sentTo === null ? "Record now, and have it written down once you add a speech model." : sentTo ? `Press to record. ${sentTo} writes it down.` : "Press to record. It is written down on this computer."}</p>
        </div>
        {(now.problem || now.why) && <div class="rc-wide"><Banner tone="warn" role="alert" {...(now.why === "taken" ? { action: <Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library", params: { appId: "dev.mini.voice", section: "granted" } })}>Allow microphone</Button> } : {})}>{now.problem || SAYS[now.why]}</Banner></div>}
      </section>
    );
  }
  const on = now.phase === "recording", r = rec.list.find((x) => x.id === now.id), t = rec.transcripts.get(now.id), words = t?.words ?? [], failed = r && textState(r) === "failed";
  const why = [SAYS[now.why], now.problem].filter(Boolean).join(" ");
  return (
    <section ref={card} class="vcard rc-record rc-on" aria-label="Recording" data-phase={now.phase}>
      <div class="rc-top">
        <span class="rc-state" role="status"><i class="rc-dot" aria-hidden="true" />{on ? "Recording" : now.phase === "paused" ? "Paused" : now.phase === "saving" ? "Saving" : "Starting"}</span>
        <Clock v={v} now={now} />
      </div>
      {now.more && r && <p class="sub ell rc-adds" dir="auto">Added to “{nameOf(r)}”</p>}
      <LiveWave v={v} on={on} />
      {why && !on && <p class="sub rc-why" role="status">{why}</p>}
      <p class="rc-tail" dir="auto" data-none={words.length ? undefined : ""}>{words.length ? textOf(words, Math.max(0, words.length - 34)) : failed ? r?.problem : sentTo === null ? "It is kept, and can be written down later." : "The words show here after a few seconds."}</p>
      <div class="btns">
        <Button kind="primary" icon="check" busy={now.phase === "saving"} disabled={busy || now.phase === "saving"} onClick={() => void press("stop")}>Finish</Button>
        {now.phase === "starting" ? <span class="sub"><Spinner size={14} /> Opening the microphone</span> : now.phase !== "saving" && <button type="button" class="btn" data-first disabled={busy || (now.phase === "paused" && now.why === "long")} onClick={() => void press(on ? "pause" : "resume")}><Icon name={on ? "pause" : "mic"} size={14} />{on ? "Pause" : "Go on recording"}</button>}
      </div>
    </section>
  );
}
