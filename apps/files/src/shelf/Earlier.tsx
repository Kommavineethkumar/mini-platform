// Two other ways to look at a shared file: what is different in it now, and the version before.
import { Button, EmptyPanel, Spinner } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { changesOf, type Side } from "./changes";
import { ChangesView, factsOf } from "./ChangesView";
import type { Opened, ShelfHost } from "./host";
import { SharedView } from "./SharedView";
import type { SharedFile } from "./shelf";
import type { Version } from "./versions";
import { leafOf, type Yours } from "./yours";

type Got = { kind: "reading" } | { kind: "ready"; side: Side } | { kind: "failed"; message: string };

/** Compared with the person's own copy when it is from an earlier version, otherwise with the version before. */
export function WhatChanged({ host, file, bytes, yours, before }: { host: ShelfHost; file: SharedFile; bytes: Uint8Array<ArrayBuffer>; yours?: Yours; before?: Version }) {
  const [other, setOther] = useState(false);
  const [got, setGot] = useState<Got>({ kind: "reading" });
  const [turn, setTurn] = useState(0);
  const base = yours && !(other && before) ? "yours" : "before";
  useEffect(() => {
    const stop = new AbortController();
    setGot({ kind: "reading" });
    const read = async (): Promise<Side> => {
      if (base === "yours") { const copy = await host.readYours(file); return { name: "your copy", bytes: copy.bytes, at: copy.mtime ?? undefined }; }
      if (!before) throw new Error("nothing to compare with");
      return { name: `version ${before.version}`, bytes: await host.openBefore(file, before, stop.signal), at: before.at };
    };
    read().then((side) => { if (!stop.signal.aborted) setGot({ kind: "ready", side }); }, (e) => { if (!stop.signal.aborted) setGot({ kind: "failed", message: host.words(e) }); });
    return () => stop.abort();
  }, [base, yours?.path, before?.copy, turn]);
  const after: Side = { name: `version ${file.version}`, bytes, at: file.updatedAt };
  const changes = useMemo(() => got.kind === "ready" ? changesOf(file.name, got.side, after) : undefined, [got]);
  return <>
    {got.kind === "ready" && changes ? <ChangesView file={file.name} before={got.side} after={after} changes={changes} />
      : got.kind === "failed" ? <EmptyPanel size="compact" kind="error" title="This can't be compared" body={got.message} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />
        : <div class="shelf-wait" role="status"><Spinner /><p>Comparing…</p></div>}
    {base === "yours" && yours && host.draft(yours.path) && <p class="shelf-quiet">Your unsaved edits to {leafOf(yours.path)} are not in this comparison.</p>}
    {yours && before && <p class="shelf-quiet"><button type="button" class="shelf-link" onClick={() => setOther((v) => !v)}>{base === "yours" ? `Compare with version ${before.version} instead` : "Compare with your copy instead"}</button></p>}
  </>;
}

/** The version before, to look at, to save, and for the sharer to bring back. */
export function Earlier({ host, file, before, busy, onSave, onBack, onClose }: { host: ShelfHost; file: SharedFile; before: Version; busy: boolean; onSave: (bytes: Uint8Array<ArrayBuffer>) => void; /** Not there for anyone but the sharer. */ onBack?: () => void; onClose: () => void }) {
  const [opened, setOpened] = useState<Opened>({ kind: "reading" });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    setOpened({ kind: "reading" });
    host.openBefore(file, before, stop.signal).then((bytes) => { if (!stop.signal.aborted) setOpened({ kind: "ready", bytes }); }, (e) => { if (!stop.signal.aborted) setOpened({ kind: "failed", message: host.words(e) }); });
    return () => stop.abort();
  }, [turn]);
  const ready = opened.kind === "ready", as: SharedFile = { ...file, size: before.size };
  return <>
    <div class="shelf-before">
      <p class="shelf-before-what" role="status"><strong>You're looking at version {before.version}</strong><span>{factsOf(before)}{before.note ? ` · ${before.note}` : ""}</span></p>
      <div class="shelf-actions">
        <Button size="sm" onClick={onClose}>Show version {file.version}</Button>
        <Button size="sm" icon="download" disabled={!host.canSave || !ready || busy} onClick={() => { if (ready) onSave(opened.bytes); }}>Save this version</Button>
        {onBack && <Button size="sm" haspopup="dialog" disabled={host.state !== "live" || !ready || busy} onClick={onBack}>Bring it back…</Button>}
      </div>
    </div>
    <div class="shelf-inside">{ready ? <SharedView file={as} bytes={opened.bytes} />
      : opened.kind === "reading" ? <div class="shelf-wait" role="status"><Spinner /><p>Opening version {before.version}…</p></div>
        : <EmptyPanel size="compact" kind="error" title={`Version ${before.version} can't be opened`} body={opened.message} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />}</div>
  </>;
}
