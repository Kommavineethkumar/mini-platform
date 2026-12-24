// "Photo" and "File" in the phone's box: pick or take one and it lands on the computer, a photo in Pictures, a file in "From your
// phone", before anything is asked. Then the person says where it goes from there: into a note, into another folder, or back out.
// A Canvas board is not among them: a board holds shapes, words and links, and no picture. The pure part is ../photo.ts and ../sendfile.ts.
import { useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { FILES_APP_ID, actionProvided, isObj } from "../model";
import { undoIn } from "../keep";
import { PHOTOS_MAX, PICTURE_KEEP, photoName, photoProblem, photosSaid, readyPhoto, type ReadyPhoto } from "../photo";
import {
  FILES_LIST, FILES_MOVE, FILES_TRASH, FILE_KEEP, PHONE_FOLDER, folderOf, foldersIn, isPicture, noteWith, notesDraw, sendFile, tooBig,
  type Call, type Folder, type SentFile,
} from "../sendfile";
import type { RemoteCtl } from "./state";

export interface PhotoSend {
  busy: boolean; said: string;
  /** What was sent last, where it is now. */
  kept: SentFile[];
  /** What Undo runs, newest last. Empty: nothing to undo. */
  undo: Call[];
  /** The folders to choose from, while they are shown. */
  folders: Folder[] | null;
  send(files: File[]): Promise<void>;
  sendFiles(files: File[]): Promise<void>;
  intoNote(): Promise<void>;
  chooseFolder(): Promise<void>;
  move(to: Folder): Promise<void>;
  takeBack(): Promise<void>;
  closeFolders(): void;
}

export function usePhotoSend(ctl: RemoteCtl, ready: (f: Blob) => Promise<ReadyPhoto> = readyPhoto): PhotoSend {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [kept, setKept] = useState<SentFile[]>([]);
  const [undo, setUndo] = useState<Call[]>([]);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const run = (c: Call, key: string) => ctl.send({ op: "invoke_action", action: c.action, input: c.input }, key);
  const each = async (picked: File[], what: "photo" | "file", one: (file: File, i: number, of: number) => Promise<{ sent: SentFile; smaller?: boolean } | "waits">) => {
    const files = picked.slice(0, PHOTOS_MAX);
    if (!files.length || busy) return;
    ctl.haptic();
    setBusy(true); setKept([]); setUndo([]); setFolders(null);
    const done: SentFile[] = [];
    let failed = 0, smaller = false, why = "";
    for (const [i, file] of files.entries()) {
      setSaid(files.length > 1 ? `Sending ${what} ${i + 1} of ${files.length}…` : `Sending the ${what}…`);
      try {
        const r = await one(file, i, files.length);
        if (r === "waits") { setSaid("Waiting for a yes on your computer."); setBusy(false); return; }
        done.push(r.sent);
        smaller ||= !!r.smaller;
      } catch (e) { failed++; why ||= photoProblem(e instanceof Error ? e.message : ""); }
    }
    setKept(done);
    // Files' own undo of the newest file takes the whole save away; a photo is put in Trash by its path.
    const save = done.at(-1)?.undo;
    setUndo(save ? [save] : actionProvided(ctl.snapshot, FILES_TRASH) ? done.filter((d) => d.path).map((d) => ({ action: FILES_TRASH, input: { path: d.path } })) : []);
    setSaid(photosSaid(done.length, failed, smaller, why, what, what === "photo" ? "Pictures" : `“${PHONE_FOLDER}”`) + (picked.length > PHOTOS_MAX ? ` ${PHOTOS_MAX} go at a time, so send the rest next.` : ""));
    setBusy(false);
  };
  const send = (picked: File[]) => {
    const at = new Date();
    return each(picked, "photo", async (file, i, of) => {
      const p = await ready(file);
      const r = await run({ action: PICTURE_KEEP, input: { name: photoName(at, i, of), mediaType: p.mediaType, data: p.data } }, "photo");
      if (r.ok && r.status === "pending") return "waits";
      if (!r.ok) throw new Error(r.error?.message);
      const out = isObj(r.output) ? r.output : {};
      return { sent: { path: typeof out.path === "string" ? out.path : "", name: typeof out.name === "string" ? out.name : "" }, smaller: p.smaller };
    });
  };
  const sendFiles = (picked: File[]) => {
    let save: string | undefined;
    return each(picked, "file", async (file) => {
      const big = tooBig(file.size, ctl.via);
      if (big) throw new Error(big);
      const sent = await sendFile(file, (c) => run(c, "file"), { save, progress: (x) => setSaid(`Sending ${sentName(file.name)}, ${Math.round(x * 100)}%…`) });
      save = sent.save;
      return { sent };
    });
  };
  const paths = kept.map((k) => k.path).filter(Boolean);
  const after = async (work: () => Promise<void>) => {
    if (busy) return;
    ctl.haptic();
    setBusy(true);
    try { await work(); } catch (e) { setSaid(e instanceof Error && e.message ? e.message : "That did not work. Try again."); }
    setBusy(false);
  };
  const must = async (c: Call, key: string) => {
    const r = await run(c, key);
    if (!r.ok) throw new Error(r.error?.message ?? "");
    if (r.status === "pending") throw new Error("It waits for your yes, under Needs you.");
    return r.output;
  };
  const intoNote = () => after(async () => {
    const pictures = paths.filter(isPicture), out = await must(noteWith(pictures, new Date()), "photo:note");
    const back = undoIn(out, ctl.snapshot.apps.find((a) => a.actions?.some((x) => x.id === "notes.create.v1")));
    setKept([]); setUndo(back ? [back] : []);
    setSaid(notesDraw(ctl.snapshot) ? "It is in a new note." : "A new note names it. To see it there, turn on Pictures in notes in Settings › Labs on your computer.");
  });
  const chooseFolder = () => after(async () => {
    const found = foldersIn(await must({ action: FILES_LIST, input: { path: "" } }, "photo:folders"), folderOf(paths[0] ?? ""));
    if (!found.length) throw new Error("There is no other folder in this workspace yet.");
    setFolders(found);
  });
  const move = (to: Folder) => after(async () => {
    const back: Call[] = [], now: SentFile[] = [];
    for (const k of kept) {
      const out = await must({ action: FILES_MOVE, input: { path: k.path, to: to.path } }, "photo:move");
      const path = isObj(out) && typeof out.path === "string" ? out.path : `${to.path}/${k.name}`, u = undoIn(out, ctl.snapshot.apps.find((a) => a.id === FILES_APP_ID));
      now.push({ path, name: k.name });
      if (u) back.push(u);
    }
    setFolders(null); setKept(now); setUndo(back);
    setSaid(`${now.length === 1 ? "It is" : "They are"} in “${to.name}” now.`);
  });
  const takeBack = () => after(async () => {
    const todo = [...undo];
    setUndo([]); setKept([]); setFolders(null);
    for (const c of todo.reverse()) await must(c, "photo:undo");
    setSaid("Taken back.");
  });
  return { busy, said, kept: busy ? [] : kept, undo: busy ? [] : undo, folders, send, sendFiles, intoNote, chooseFolder, move, takeBack, closeFolders: () => setFolders(null) };
}
const sentName = (name: string) => (name.length > 28 ? `${name.slice(0, 27).trimEnd()}…` : name);

function PickButton({ icon, label, accept, disabled, onPick }: { icon: string; label: string; accept?: string; disabled?: boolean; onPick(files: File[]): void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" class="tb-btn" disabled={disabled} onClick={() => input.current?.click()}><Icon name={icon} size={14} />{label}</button>
      <input ref={input} type="file" accept={accept} multiple hidden aria-hidden="true" tabIndex={-1}
        onChange={(e) => { const el = e.currentTarget, files = [...(el.files ?? [])]; el.value = ""; onPick(files); }} />
    </>
  );
}

export function PhotoButton({ ctl, photo, disabled }: { ctl: RemoteCtl; photo: PhotoSend; disabled?: boolean }) {
  return (
    <>
      <PickButton icon="image" label="Photo" accept="image/*" disabled={disabled || photo.busy} onPick={(f) => void photo.send(f)} />
      {ctl.snapshot.apps.some((a) => a.actions?.some((x) => x.id === FILE_KEEP)) && <PickButton icon="file" label="File" disabled={disabled || photo.busy} onPick={(f) => void photo.sendFiles(f)} />}
    </>
  );
}

export function PhotoSaid({ ctl, photo }: { ctl: RemoteCtl; photo: PhotoSend }) {
  const last = photo.kept.at(-1)?.path ?? "", may = (id: string) => ctl.snapshot.apps.some((a) => a.actions?.some((x) => x.id === id));
  return (
    <div class={`photo-said${photo.said ? "" : " empty"}`}>
      <p role="status">{photo.said}</p>
      {photo.folders ? (
        <fieldset class="photo-folders" aria-label="Move it to">
          {photo.folders.map((f) => <button key={f.path} type="button" class="tb-btn" disabled={photo.busy} onClick={() => void photo.move(f)}><Icon name="folder" size={14} /><span class="photo-folder">{f.name}</span></button>)}
          <button type="button" class="tb-btn" onClick={photo.closeFolders}>Leave it there</button>
        </fieldset>
      ) : (last || photo.undo.length > 0) && !photo.busy && (
        <div class="keep-to">
          {photo.kept.some((k) => isPicture(k.path)) && may("notes.create.v1") && <button type="button" class="tb-btn" onClick={() => void photo.intoNote()}><Icon name="note" size={14} />Put in a note</button>}
          {last && may(FILES_MOVE) && may(FILES_LIST) && <button type="button" class="tb-btn" onClick={() => void photo.chooseFolder()}><Icon name="folder" size={14} />Move to…</button>}
          {last && <Button kind="ghost" onClick={() => { ctl.haptic(); void ctl.send({ op: "focus_app", appId: FILES_APP_ID, viewId: "main", openIfClosed: true, params: { path: last } }, "photo:show"); }}>Show it on the computer</Button>}
          {photo.undo.length > 0 && <Button kind="ghost" onClick={() => void photo.takeBack()}>Undo</Button>}
        </div>
      )}
    </div>
  );
}
