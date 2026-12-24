// On a finished download's card and row (Labs, `labsDownloads`): one press that puts a copy in the workspace's folder and opens it in
// the app for it, where that copy goes said beneath, and another folder for it (../keepDownload.ts).
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, IconButton, useProjectHere } from "@mini/kit";
import type { Download } from "../core/downloads";
import { KEEP_LABEL, appForDownload, folderOf, keptLine, placeFor, placeLine, readFolder } from "../core/keepDownload";
import { keepAndOpen, keepNotes, keepShown, keeping, keptHere, showKept } from "../keepDownload";
import { focusFell, useFocusBack } from "./focusFell";

/** `ok`: the row or card is still the one that was drawn when it was pressed. `sub`: the row's own class for a faint line. */
export function KeepDownload({ d, sub, ok }: { d: Download; sub: string; ok(): boolean }) {
  const project = useProjectHere();
  const [typed, setTyped] = useState<string>();
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const line = useId();
  const busy = keeping.value.includes(d.id), note = keepNotes.value[d.id];
  const app = appForDownload(d), kept = keptHere(d), place = placeFor(d, project);
  const where = kept ? keptLine(kept) : placeLine(place);
  const folderButton = () => box.current?.querySelector<HTMLElement>("[data-keep-folder] button");
  const field = useRef<HTMLInputElement>(null);
  const editing = typed !== undefined;
  useEffect(() => keepShown(d.id), [d.id]);
  useEffect(() => { if (editing) field.current?.select(); }, [editing]);
  useFocusBack(busy, folderButton);
  const label = KEEP_LABEL[app];
  const close = () => {
    setTyped(undefined);
    setProblem("");
    // The field goes with the keyboard in it.
    requestAnimationFrame(() => { if (focusFell()) folderButton()?.focus({ preventScroll: true }); });
  };
  const keepIn = () => {
    const read = readFolder(typed ?? "");
    if ("problem" in read) { setProblem(read.problem); return; }
    if (!ok()) return;
    close();
    void keepAndOpen(d, read.folder);
  };
  return (
    <div ref={box} class="keep" data-keep={app}>
      <div class="keep-acts">
        <Button size="sm" disabled={busy} label={busy ? `Keeping a copy of ${d.name}` : `${label}: ${d.name}`} describedBy={line} onClick={() => { if (ok()) void keepAndOpen(d); }}>{busy ? "Keeping a copy…" : label}</Button>
        {kept && app !== "files" && <Button size="sm" kind="ghost" label={`Show ${d.name} in Files`} disabled={busy} onClick={() => { if (ok()) void showKept(d); }}>Show in Files</Button>}
        <span data-keep-folder=""><IconButton icon="folder" size={13} disabled={busy} expanded={editing} label={`Keep ${d.name} in another folder`} onClick={() => { if (editing) close(); else setTyped(kept ? folderOf(kept.path) : place.folder); }} /></span>
      </div>
      <div class={sub} id={line} title={where}>{where}</div>
      {editing && <div class="keep-in">
        <label class="sr-only" for={`${line}-in`}>Folder in the workspace for {d.name}</label>
        <input id={`${line}-in`} class="inp" type="text" spellcheck={false} ref={field} value={typed} placeholder="reports/2026" aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${line}-no` : undefined}
          onInput={(e) => { setTyped(e.currentTarget.value); setProblem(""); }} onKeyDown={(e) => {
            if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
            // Escape closes this field and not the list it is in.
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Enter") keepIn(); else close();
          }} />
        <Button size="sm" onClick={keepIn}>Keep here</Button>
        {problem && <span id={`${line}-no`} class={`${sub} keep-no`} role="alert">{problem}</span>}
      </div>}
      {note && <div class={`${sub} keep-no`} role="status">{note}</div>}
    </div>
  );
}
