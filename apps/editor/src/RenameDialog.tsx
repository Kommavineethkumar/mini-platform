// The Rename dialog: the name as it is, ready to be typed over, and why a name did not work.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field } from "@mini/kit";
import { basename, dirname } from "./paths";
import { stemLength } from "./rename";

export function RenameDialog({ path, folder, onRename, onClose }: {
  path: string; folder: boolean;
  /** Answers why it did not work, or null once it is done. */
  onRename: (name: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const was = basename(path);
  const [name, setName] = useState(was);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flight = useRef(false), live = useRef(true), box = useRef<HTMLDivElement>(null);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => {
    const input = box.current?.querySelector("input");
    input?.focus();
    input?.setSelectionRange(0, stemLength(was, folder));
  }, []);
  const go = async () => {
    if (flight.current) return;
    flight.current = true;
    setBusy(true); setError(null);
    const why = await onRename(name);
    flight.current = false;
    if (!live.current) return;
    setBusy(false);
    if (why) { setError(why); box.current?.querySelector("input")?.focus(); }
  };
  const close = () => { if (!flight.current) onClose(); };
  return (
    <Dialog title={`Rename ${was}`} sub={dirname(path) ? `in ${dirname(path)}/` : "in the workspace folder"} width={400} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || !name.trim()} onClick={() => void go()}>{busy ? "Renaming…" : "Rename"}</Button></>}>
      <div ref={box}><Field label="New name" value={name} onInput={(next) => { setName(next); setError(null); }} onEnter={() => void go()} /></div>
      {error && <ErrorNote error={error} />}
    </Dialog>
  );
}
