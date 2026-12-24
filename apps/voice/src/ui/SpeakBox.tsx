// A text box that can also be spoken into: a message to the team, and an answer to one. What is said is added to what is there, as
// words the person reads and can fix.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Pill, TextArea } from "@mini/kit";
import { ListenTimer } from "./LiveBits";
import { useDictation, type Speech } from "./useDictation";

/** What is said, after what is there already. */
export const joined = (was: string, words: string) => [was.trimEnd(), words].filter(Boolean).join(" ");

export function SpeakBox({ label, value, max, onText, speech, onStart, onBusy, disabled, focus, onLeft }: { label: string; value: string; max: number; onText: (t: string) => void; speech: Speech; /** The microphone is about to open. */ onStart: () => void; /** Words are still coming, so what is in the box is not all of it. */ onBusy: (on: boolean) => void; disabled?: boolean; /** Take the keyboard when it appears: the words, or the button to speak. */ focus?: boolean | "speak"; /** As in `useDictation`: the box goes while somebody still speaks into it. */ onLeft?: () => ((words: string) => void) | null }) {
  const root = useRef<HTMLDivElement>(null), now = useRef(value);
  useLayoutEffect(() => { if (focus) root.current?.querySelector<HTMLElement>(focus === "speak" ? "button" : "textarea")?.focus(); }, []);
  now.current = value;
  const [sentTo, setSentTo] = useState("");
  useEffect(() => { let live = true; void speech.sentTo?.().then((to) => { if (live) setSentTo(to); }, () => { /* pressing Speak says what is wrong */ }); return () => { live = false; }; }, []);
  const d = useDictation(speech, (words) => onText(joined(now.current, words)), onLeft);
  const listening = d.phase === "listening", busy = d.phase !== "off";
  useEffect(() => { onBusy(busy); }, [busy]);
  return (
    <div ref={root} class="say-box">
      <TextArea ariaLabel={label} rows={4} value={value} maxLength={max} disabled={disabled} onInput={(t) => onText(t.replace(/\n+/g, " "))} placeholder="Press Speak and say it, or type it here." />
      {d.interim && <p class="sub say-interim" dir="auto">{d.interim}</p>}
      <div class="btns">
        {/* One button all the way through, so the keyboard stays on it. */}
        <Button kind={value.trim() || busy ? "" : "primary"} icon={listening ? "stop" : "mic"} busy={d.phase === "working"} disabled={disabled} onClick={() => { if (listening) d.done(); else if (d.phase === "off") { onStart(); d.start(); } }}>
          {listening ? "Stop and write it down" : d.phase === "working" ? "One moment…" : value.trim() ? "Speak more" : "Speak"}
        </Button>
        {listening && <><Pill kind="danger" dot>Listening</Pill><ListenTimer /></>}
      </div>
      {sentTo && <p class="sub">{sentTo} writes down what you say. The recording is sent there.</p>}
      <div class="sr-only" role="status">{listening ? "Listening" : d.phase === "working" ? "Writing down what you said" : ""}</div>
      {d.problem && <p class="sub ho-note" role="alert">{d.problem} {d.again && <Button size="sm" onClick={d.again}>Try again</Button>}</p>}
    </div>
  );
}
