import { useMemo, useState } from "preact/hooks";
import { Banner, Button, Dialog, ErrorNote, Spinner } from "@mini/kit";
import { cutSaid, entryOf, secretIn, type PinEntry } from "../core/pins";
import { answersMark } from "../core/questions";
import type { Session } from "../core/session";
import { PinnedCopy, useDrawn } from "./Pins";
import type { DoneRun } from "./snippetRuns";

interface Props {
  run: DoneRun;
  session: Session;
  /** The team's name. */
  team: string;
  offline: boolean;
  /** This person has one there now, which this one replaces. */
  again: boolean;
  onPin(entry: Omit<PinEntry, "by">): Promise<void>;
  onClose(): void;
}

/** Shows exactly what goes to the team, before anything leaves this device: what is drawn here is what is sent. */
export function PinResult({ run, session, team, offline, again, onPin, onClose }: Props) {
  const spec = useDrawn(run, session);
  const goes = useMemo(() => spec && entryOf(spec, run.source, answersMark(run.used)), [spec, run]);
  const secret = useMemo(() => spec && secretIn(spec), [spec]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pin = async () => {
    if (!goes) return;
    setBusy(true);
    setError("");
    try { await onPin(goes); } catch (e) { setError(e instanceof Error ? e.message : "The result could not be pinned. Try again."); setBusy(false); }
  };
  const cut = goes && cutSaid(goes);
  return (
    <Dialog title={again ? "Replace my pin" : "Pin this result"} width={560} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || !goes || !!secret} onClick={() => void pin()}>{again ? "Replace my pin" : "Pin the result"}</Button></>}>
      <div class="sf-share">
        <p class="sf-p" data-tells>Everyone in {team} sees this copy under the snippet. It stays as it is when you run the script again.{again && " It takes the place of the one you pinned before."}</p>
        {goes ? <PinnedCopy copy={goes} label="What everyone sees" /> : <p class="sf-muted" role="status"><Spinner size={12} /> Drawing it…</p>}
        <dl class="sf-goes">
          <dt>Shared</dt><dd>What you see above, as words and numbers{cut && `: ${cut[0]?.toLowerCase()}${cut.slice(1)}`}</dd>
          <dd>Your name, as the person who pinned it</dd>
          {goes?.given && <dd>Which answers on the page it was made with, to say when they change</dd>}
          <dt>Not shared</dt><dd>The files your scripts read</dd>
          {cut && <dd>The rest of the result</dd>}
          {run.value !== undefined && run.printed.length > 0 && <dd>The lines the script printed</dd>}
        </dl>
        {secret && <Banner tone="danger" role="alert">{secret}</Banner>}
        {offline && <p class="sf-muted" role="status">You are offline. It goes to the team when you are back online.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
