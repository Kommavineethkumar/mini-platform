// Settings › Diagnostics › More options: "Record a slow moment". One row. Press Record 30 seconds, do the thing that feels
// slow, and Mini saves one small file of its own processor and memory numbers and window-opening times for a support message
// (the words and the file are ./slowMoment.ts; the recorder is ./slowMomentLive.ts). Always a deliberate press: nothing records
// by itself, and nothing is sent anywhere. It needs System Monitor; without it the row says so and points at the Library.
import { useEffect, useReducer, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { PREVIEW } from "../../state/packPreview";
import type { PageProps } from "../common/shell";
import { SYSMON_ID, type DiagnosticsOffer } from "./diagnosticsModel";
import { SLOW_MOMENT_MS, type FailReason, type Recorder, type RecorderState } from "./slowMoment";
import { slowMoment } from "./slowMomentLive";
import { Setting } from "./SettingsUi";

const FAILED: Record<FailReason, string> = {
  denied: "Mini could not read its resource use because System Monitor is not allowed to. Check its permissions in the Library, then try again.",
  pending: "Waiting for your approval in Requests.",
  unreachable: "Mini could not reach its host, so nothing was recorded.",
  short: "That was too short to be useful. Try again for 30 seconds.",
  blocked: "Mini could not save the file. Your system did not allow it.",
};

const secondsLeft = (s: RecorderState, now: number) => Math.max(0, Math.ceil((s.startedAt + SLOW_MOMENT_MS - now) / 1000));
const secondsText = (n: number) => `${n} ${n === 1 ? "second" : "seconds"}`;

/** The recorder's state, redrawn when it changes. */
function useRecorder(r: Recorder): RecorderState {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => r.subscribe(() => redraw(0)), [r]);
  return r.state();
}

export function SlowMomentRow({ offer, navigate, recorder = slowMoment }: { offer: DiagnosticsOffer; navigate: PageProps["navigate"]; recorder?: Recorder }) {
  const s = useRecorder(recorder);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (s.phase !== "recording") return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [s.phase, s.startedAt]);
  // A pack preview makes no requests, so there is nothing to record.
  if (PREVIEW) return null;

  const title = "Record a slow moment";
  if (s.phase === "idle" && offer.kind !== "open") {
    const off = offer.kind === "disabled";
    return (
      <Setting id="slow-moment" title={title} sub={off ? "System Monitor is off." : "Slow-moment recording uses System Monitor."}
        control={off
          ? <Button onClick={() => navigate("library", { appId: SYSMON_ID })}>Turn on</Button>
          : <Button onClick={() => navigate("library", offer.kind === "install" ? { appId: SYSMON_ID } : { tab: "apps" })}>Open Library</Button>} />
    );
  }

  if (s.phase === "recording") {
    const left = secondsLeft(s, now);
    // Said aloud every 5 seconds, not every second.
    const spoken = Math.min(SLOW_MOMENT_MS / 1000, Math.ceil(left / 5) * 5);
    return (
      <Setting id="slow-moment" title={title}
        sub={<>
          Recording. Do the thing that feels slow. {secondsText(left)} left.
          <span class="sr-only" role="status" aria-live="polite">{`Recording. About ${secondsText(spoken)} left.`}</span>
        </>}
        control={<Button kind="primary" icon="stop" onClick={() => recorder.stop()}>Stop and save</Button>} />
    );
  }
  if (s.phase === "saving") {
    return <Setting id="slow-moment" title={title} sub="Saving…" control={<Button disabled>Stop and save</Button>} />;
  }
  if (s.phase === "done") {
    return (
      <Setting id="slow-moment" title={title}
        sub={`Saved ${s.file ?? "the file"} to your downloads. You can attach it to a support message. It has Mini's numbers only, no page text, addresses or names.`}
        control={<Button onClick={() => recorder.start()}>Record again</Button>} />
    );
  }
  if (s.phase === "failed") {
    const blocked = s.reason === "blocked";
    return (
      <Setting id="slow-moment" title={title} sub={FAILED[s.reason ?? "short"]}
        control={blocked
          ? <Button kind="primary" onClick={() => recorder.retrySave()}>Try saving again</Button>
          : <Button onClick={() => recorder.start()}>Try again</Button>} />
    );
  }
  return (
    <Setting id="slow-moment" title={title}
      sub="Saves 30 seconds of Mini's processor and memory use and how long windows took to open, as a file for support. Nothing is uploaded."
      help="The file has numbers and app names only: no page text, addresses, file names or names of people. It goes to your downloads, and Mini keeps nothing."
      control={<Button icon="clock" onClick={() => recorder.start()}>Record 30 seconds</Button>} />
  );
}
