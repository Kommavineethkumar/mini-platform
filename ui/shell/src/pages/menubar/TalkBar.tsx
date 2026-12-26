// Talking to Mini in the menu bar window: this stands where the box is while the person talks. The bars are their own voice, one line
// says whose turn it is, and one round button always does the next sensible thing: send what was said now, talk, talk over the answer,
// or stop the work. The words and the answers are in the conversation above it, like typed ones.
import { useEffect, useRef } from "preact/hooks";
import type { Ref } from "preact";
import { Button, Icon, IconButton, platformKind } from "@mini/kit";
import { openMicSettings } from "../../state/desktopBridge";
import type { GlanceTalk, TalkPhase } from "../../state/glanceTalk";
import { sendGlanceAct } from "../../state/glancePresenter";
import { talkLevel } from "./talkMic";

const BARS = 28;
/** A voice at arm's length gives about .1: that fills most of a bar. */
export const barHeight = (level: number): number => Math.min(1, Math.max(.12, Math.sqrt(Math.max(0, level)) * 2.2));

/** The last second and a half of the person's voice, newest at the right. Drawn straight on the bars: twenty times a second. */
function Meter({ phase }: { phase: TalkPhase }) {
  const ref = useRef<HTMLSpanElement>(null);
  const live = phase === "listening";
  useEffect(() => {
    const el = ref.current;
    if (!el || !live) return;
    const pop = el.closest<HTMLElement>(".mb-pop");
    const seen: number[] = Array(BARS).fill(.12);
    const off = talkLevel.subscribe((v) => {
      seen.push(barHeight(v)); seen.shift();
      seen.forEach((h, i) => { (el.children[i] as HTMLElement).style.transform = `scaleY(${h.toFixed(3)})`; });
      pop?.style.setProperty("--lv", Math.max(...seen.slice(-4)).toFixed(2));
    });
    return () => { off(); pop?.style.removeProperty("--lv"); for (const b of el.children) (b as HTMLElement).style.transform = ""; };
  }, [live]);
  return <span class="mb-meter" data-phase={phase} aria-hidden="true" ref={ref}>{Array.from({ length: BARS }, (_, i) => <i key={i} style={{ "--i": i }} />)}</span>;
}

const LINE: Record<TalkPhase, string> = {
  starting: "Opening the microphone", listening: "Listening", reading: "Getting your words", thinking: "Working on it", speaking: "Speaking", ready: "The microphone is off.", error: "",
};
const MAIN: Record<TalkPhase, { icon: string; label: string }> = {
  starting: { icon: "mic", label: "Opening the microphone" }, listening: { icon: "send", label: "Send now" }, reading: { icon: "send", label: "Getting your words" },
  thinking: { icon: "stop", label: "Stop" }, speaking: { icon: "mic", label: "Talk over it" }, ready: { icon: "mic", label: "Talk" }, error: { icon: "refresh", label: "Try again" },
};
const os = platformKind();
/** Only a Mac and Windows keep a list of the apps that may listen. */
const HAS_LIST = os === "mac" || os === "windows";
const FIX = { voice: "Open Voice", models: "Open Settings", microphone: os === "mac" ? "Open System Settings" : "Open Settings", library: "Open the Library" } as const;

const act = (op: "tap" | "retry" | "end") => { void sendGlanceAct({ kind: "talk", op }); };
export const endTalk = () => act("end");

export function TalkBar({ talk, mainRef }: { talk: GlanceTalk; mainRef: Ref<HTMLButtonElement> }) {
  const { phase, error } = talk, main = MAIN[phase];
  // Not `disabled`: the keyboard stays on it while the microphone opens.
  const idle = phase === "starting" || phase === "reading";
  const fix = error?.fix && (error.fix !== "microphone" || HAS_LIST) ? error.fix : undefined;
  const line = talk.note ?? LINE[phase];
  return (
    <section class="mb-talk" data-phase={phase} aria-label="Talk to Mini">
      {error && (
        <div class="mb-talk-err" role="alert">
          <span class="ttl"><Icon name="warn" size={14} color="var(--warn-ink)" />{error.title}</span>
          <span class="sub">{error.text}</span>
          {!!error.steps?.length && !fix && <ol>{error.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
        </div>
      )}
      <div class="mb-talk-row">
        <IconButton icon="x" label="End and type instead" onClick={endTalk} />
        <div class="mb-talk-mid">
          {!error && <Meter phase={phase} />}
          {!error && <span class="mb-talk-line" role="status" key={line}>{line}</span>}
          {fix && <Button size="sm" onClick={() => { if (fix === "microphone") openMicSettings(); else void sendGlanceAct({ kind: "open", target: "fix" }); }}>{FIX[fix]}</Button>}
        </div>
        <button type="button" class="mb-talk-main" ref={mainRef} aria-label={main.label} title={main.label} aria-disabled={idle || undefined}
          onClick={idle ? undefined : () => act(phase === "error" ? "retry" : "tap")}><Icon name={main.icon} size={18} /></button>
      </div>
    </section>
  );
}
