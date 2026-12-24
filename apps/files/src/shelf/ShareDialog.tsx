// "Share with <workspace>…": exactly what teammates will see, and one button that does it. Until that button nothing leaves this device.
import { Banner, Button, Dialog, Field, Icon, ProgressLine } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { formatBytes } from "../core";
import { useFocusBack } from "../focus";
import { ShelfProblem } from "./copy";
import { type Facts, lookAt, readOwn } from "./disk";
import { type Bytes, shelfWords } from "./jobs";
import { cleanWhy, WHY_MAX } from "./shelf";

export interface ShareDialogProps {
  path: string;
  workspace: string | undefined;
  /** The workspace's or project's name. */
  team: string;
  /** Why the button waits, in words: opening, offline. */
  wait?: string;
  /** The file is open here with edits that are not saved. */
  draft: boolean;
  /** This person already shares this very file. */
  onShelf?: () => void;
  /** The request this file is picked for. `gone`: it was closed while the dialog was open. */
  request?: { name: string; what: string; why: string; gone: boolean };
  share: (file: Bytes, why: string, onPart: (done: number, of: number) => void, signal: AbortSignal) => Promise<unknown>;
  onClose: () => void;
}

export function ShareDialog({ path, workspace, team, wait, draft, onShelf, request, share, onClose }: ShareDialogProps) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [facts, setFacts] = useState<Facts | string>();
  const [why, setWhy] = useState(request?.why ?? "");
  const [error, setError] = useState("");
  const [part, setPart] = useState<number>();
  const job = useRef<AbortController>();
  useEffect(() => {
    let live = true;
    void lookAt(path, workspace).then((found) => { if (live) setFacts(found); });
    return () => { live = false; job.current?.abort(); };
  }, [path, workspace]);

  const ready = typeof facts === "object";
  const sending = part !== undefined;
  useFocusBack(sending);
  const go = async () => {
    if (!ready || sending || wait) return;
    const mine = new AbortController();
    job.current = mine;
    setError("");
    setPart(0);
    try {
      const file = await readOwn(path, workspace);
      if (mine.signal.aborted) return;
      if (file.bytes.length !== facts.size) {
        // What was on screen is what the person agreed to.
        setFacts({ size: file.bytes.length, mtime: file.mtime });
        throw new ShelfProblem("This file changed while the dialog was open. Its size is up to date now. Press Share file again if that is right.");
      }
      await share(file, cleanWhy(why), (done, of) => { if (!mine.signal.aborted) setPart(done / of); }, mine.signal);
    } catch (e) {
      if (!mine.signal.aborted) setError(shelfWords(e));
    } finally { if (!mine.signal.aborted) setPart(undefined); }
  };

  const percent = Math.round((part ?? 0) * 100);
  return <Dialog title={`Share with ${team}`} width={460} onClose={onClose}
    footer={<><Button onClick={onClose}>{typeof facts === "string" ? "Close" : "Cancel"}</Button>
      {typeof facts !== "string" && <Button kind="primary" disabled={!ready || sending || !!wait} onClick={() => void go()}>{sending ? "Sharing…" : "Share file"}</Button>}</>}>
    <div class="shelf-share">
      <div class="shelf-what"><span class="shelf-icon" aria-hidden="true"><Icon name="file" size={18} /></span>
        <p><strong>{name}</strong><span class="shelf-size">{ready ? formatBytes(facts.size) : facts === undefined ? "Looking at the file…" : "Not shared"}</span></p></div>
      {typeof facts === "string" ? <Banner tone="warn" role="alert">{facts}</Banner> : <>
        <Field label="Why (optional)" value={why} onInput={(text) => setWhy(text.slice(0, WHY_MAX))} placeholder="Please check the numbers on page 2" disabled={sending} onEnter={() => void go()} />
        <p class="shelf-says">Everyone who can open {team} will see this copy, the file's name, your name and what you write here. They can comment on it and save it. Your own file stays where it is, and its folder isn't shown.</p>
        {request && <p class="shelf-note" role={request.gone ? "status" : undefined}><Icon name="info" size={13} /><span>{request.gone ? "This request is closed. You can still share the file." : `This answers ${request.name}'s request: “${request.what}”`}</span></p>}
        {draft && <p class="shelf-note"><Icon name="info" size={13} />Your unsaved edits are not in this copy. Save the file first to include them.</p>}
        {onShelf && <p class="shelf-note"><Icon name="info" size={13} /><span>You already share this file. <button type="button" class="shelf-link" onClick={onShelf}>Look at that copy</button> to update it instead.</span></p>}
        {wait && !sending && <p class="shelf-note" role="status"><Icon name="cloudoff" size={13} />{wait}</p>}
        {error && <Banner tone="danger" role="alert">{error}</Banner>}
        {sending && <div class="shelf-sending"><ProgressLine value={part} label={`Sharing ${name}`} /><span aria-hidden="true">{percent}%</span></div>}
      </>}
    </div>
  </Dialog>;
}
