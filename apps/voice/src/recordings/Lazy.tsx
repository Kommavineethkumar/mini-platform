// The library is read from disk only when Recordings is opened, so Talk starts as fast as before.
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, Spinner } from "@mini/kit";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import type { VoiceView } from "../ui/useVoice";
import type { Open } from "./Recordings";
import { readSignal } from "./service";

export type OpenRecording = Open;
type Home = typeof import("./Recordings").RecordingsHome;

export function LazyRecordings(props: { v: VoiceView; host: Pick<Host, "speech">; cfg: VoiceSettings; open: Open | null; onOpen: (o: Open | null) => void }) {
  const [Page, setPage] = useState<{ is: Home } | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    void import("./Recordings").then((m) => { if (live) setPage({ is: m.RecordingsHome }); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [turn]);
  if (failed) return <div class="vbody"><Banner tone="warn" role="alert" action={<Button size="sm" onClick={() => setTurn(turn + 1)}>Try again</Button>}>Recordings did not open.</Banner></div>;
  if (!Page) return <div class="vbody"><div class="note" role="status"><Spinner size={14} /><span>Loading your recordings…</span></div></div>;
  return <Page.is {...props} />;
}

/** Whether a recording is going on, for the mark on the tab. */
export function useRecordingNow(v: Pick<VoiceView, "recording">): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setInterval(() => setOn(readSignal(v.recording?.current)?.phase === "recording"), 500); return () => clearInterval(t); }, []);
  return on;
}
