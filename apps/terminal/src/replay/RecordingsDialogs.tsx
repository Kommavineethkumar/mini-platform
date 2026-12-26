// The windows of recordings, loaded with the first one that opens.
import { Dialog, EmptyPanel } from "@mini/kit";
import { PlayDialog } from "./PlayDialog";
import { RecordingsList } from "./RecordingsList";
import type { RecordingsApp, View } from "./useRecordings";
import "./recordings.css";

export function RecordingsDialogs({ app, view }: { app: RecordingsApp; view: View }) {
  if (view.kind === "play") return <PlayDialog key={view.id} app={app} id={view.id} note={view.note} />;
  if (view.kind === "making") return <Dialog class="rply" title="Recording" width={1160} onClose={app.close}><EmptyPanel kind="loading" title="Getting your recording ready" body="Looking for values that look like secrets, to cover them." announce /></Dialog>;
  return <RecordingsList app={app} from={view.from} />;
}
