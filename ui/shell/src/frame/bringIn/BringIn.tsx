// The "Bring something in" sheet: choose or drop files, read in plain words what each is and where it will go, press once.
// recognise.ts says what a file is, places.ts where it can go and in which words, carry.ts takes it there. What an app
// asks before it saves is asked in that app; this sheet only says that it will.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, Icon, IconButton, LinkButton } from "@mini/kit";
import { api, explain } from "../../api/client";
import { InstallFlow, type InstallTarget } from "../../pages/library/InstallFlow";
import { installSource } from "../../pages/library/logic";
import { PackageError, readPackage } from "../../pages/settings/packageRead";
import { bytes } from "../../pages/common/format";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { activeWorkspaceId, appById, contexts, newWorkspaceOpen, openCore, refreshApps, toast } from "../../state/store";
import { workspaceEdit } from "../../state/workspaceEdit";
import { canMakeFolder, folderPlace, makeFolder } from "../../state/workspaceFolder";
import { broughtBackup } from "../../state/broughtBackup";
import type { Taker } from "@mini/bring/kinds";
import { refusalWords } from "@mini/bring/text";
import { addBookmarks, addNotes, handToApp, hasFolder, keepCopy, type Outcome } from "./carry";
import { APP, madeWords, needsOf, type AppKey, type Needs, type Place } from "./places";
import { addToBringIn, closeBringIn, dropRow, openBringIn, placeOf, readDropped, rows, setRow, type Row } from "./store";
import "./bringIn.css";

const files = (k: number) => `${k} ${k === 1 ? "file" : "files"}`;
/** The app takes the file itself and shows its own next step, so it has to be in front: one at a time. */
const needsLook = (p: Place) => p.id === "hand" || p.id === "package" || p.id === "workspace" || p.id === "restore";

interface Other { pick: number; words: string }

export function BringInSheet() {
  const picker = useRef<HTMLInputElement>(null), folderPicker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState<boolean | null>(null);
  const [adding, setAdding] = useState<AppKey | null>(null);
  const [flow, setFlow] = useState<InstallTarget & { row?: number } | null>(null);
  const list = rows.value, apps = appById.value;
  // No folder yet, and Mini can make one: bringing a file in makes it, and each such row says so.
  const makes = folder === false && canMakeFolder();
  const [place, setPlace] = useState<string | null>(null);
  useEffect(() => { let live = true; if (makes) void folderPlace(activeWorkspaceId.value).then((p) => { if (live) setPlace(p); }); return () => { live = false; }; }, [makes, activeWorkspaceId.value]);
  const has = { app: (id: string) => !!apps.get(id)?.enabled, folder, makes };

  // Asked again when an app that can tell arrives, and when the person comes back from choosing a folder.
  const spot = contexts.value?.local.find((w) => w.id === activeWorkspaceId.value)?.folder;
  const writer = has.app(APP.files.id) || has.app(APP.editor.id);
  useEffect(() => { let live = true; void hasFolder().then((x) => { if (live) setFolder(x); }); return () => { live = false; }; }, [writer, spot, activeWorkspaceId.value]);

  const needs = (r: Row): Needs => needsOf(placeOf(r), has);
  /** The other places it could go: not offered when one would only lead to something else to set up first. */
  const othersOf = (r: Row): Other[] => (r.words?.places ?? []).flatMap((p, pick) => (pick !== r.pick && p.instead && !needsOf(p, has) ? [{ pick, words: p.instead }] : []));
  const ready = list.filter((r) => r.state === "ready" && placeOf(r) && !needs(r));
  const held = list.filter((r) => r.state === "ready" && needs(r));
  const quiet = ready.filter((r) => !needsLook(placeOf(r) as Place));
  const looks = ready.filter((r) => needsLook(placeOf(r) as Place));
  const looking = list.some((r) => r.state === "looking");
  const only = list.length === 1 ? list[0] : undefined;

  const land = (r: Row, o: Outcome) => setRow(r.id, o.ok ? { state: "done", note: o.note, open: o.open, undo: o.undo } : { state: "failed", note: o.note });

  /** Everything that needs no further look: notes in one go, then the rest in order. */
  const runQuiet = async (todo: Row[]) => {
    for (const r of todo) setRow(r.id, { state: "working" });
    let noFolder = "";
    if (makes && todo.some((r) => placeOf(r)?.id === "keep")) {
      try { await makeFolder(activeWorkspaceId.peek()); setFolder(true); } catch (e) { noFolder = explain(e); }
    }
    const notes = todo.filter((r) => placeOf(r)?.id === "note" && r.file);
    const outs = notes.length ? await addNotes(notes.map((r) => r.file as File)) : [];
    for (const [i, r] of notes.entries()) land(r, outs[i] as Outcome);
    for (const r of todo) {
      const p = placeOf(r);
      if (!r.file || !p) continue;
      if (p.id === "bookmarks") land(r, await addBookmarks(r.file));
      if (p.id === "keep" && p.app) land(r, noFolder ? { ok: false, note: `The folder could not be made. ${noFolder}` } : await keepCopy(r.file, p.app));
    }
    // One file, done: show it, rather than a sheet that says it is there.
    const now = rows.peek().find((r) => r.id === only?.id);
    if (now?.state === "done") { closeBringIn(); now.open?.go(); toast(now.note ?? "Done", { icon: "check", private: true, ...(now.undo ? { action: "Undo", undo: true, onAction: now.undo } : {}) }); }
  };

  /** The files are unpacked only now, for the app that takes them. */
  const takeTo = async (r: Row, app: AppKey): Promise<Outcome> => {
    if (!r.give) return r.file ? handToApp(app, r.file) : { ok: false, note: "The file is gone. Choose it again." };
    try { return await handToApp(app, await r.give(app as Taker)); } catch (e) { return { ok: false, note: refusalWords(e) }; }
  };

  /** The app shows what it found and asks; the sheet steps aside, and offers the rest from a notice. */
  const runLook = async (r: Row) => {
    const p = placeOf(r);
    if (p?.id === "workspace") { closeBringIn(rows.peek().length > 1); dropRow(r.id); newWorkspaceOpen.value = true; return; }
    if (p?.id === "restore") {
      // One that lies in a folder or a ZIP is read out of it only now.
      try { broughtBackup.value = r.file ?? (await r.give?.("restore"))?.[0]?.file ?? null; } catch (e) { setRow(r.id, { state: "failed", note: refusalWords(e) }); return; }
      dropRow(r.id);
      closeBringIn(rows.peek().length > 0);
      openCore("settings", "privacy", { row: "backup-restore" }); // the row is in a folded part, and so is the window it opens
      return;
    }
    if ((!r.file && !r.give) || !p) return;
    setRow(r.id, { state: "working" });
    if (p.id === "package" && r.file) {
      try { const got = await readPackage(r.file); setFlow({ source: { kind: "bytes", base64: got.base64 }, name: got.preview.name, row: r.id }); }
      catch (e) { setRow(r.id, { state: "failed", note: e instanceof PackageError ? e.message : "Mini could not read that file." }); }
      return;
    }
    const o = await takeTo(r, p.app as AppKey);
    land(r, o);
    if (!o.ok) return;
    dropRow(r.id);
    const left = rows.peek().filter((x) => x.state === "ready" && placeOf(x)).length;
    closeBringIn(left > 0);
    if (left) toast(`${files(left)} still to bring in`, { icon: "file", action: "Continue", onAction: () => openBringIn(), ttl: 60_000 });
  };

  const go = async (one?: Row) => {
    if (busy) return;
    setBusy(true);
    try { if (one) await runLook(one); else if (quiet.length) await runQuiet(quiet); else if (looks[0]) await runLook(looks[0]); }
    finally { setBusy(false); }
  };

  const addApp = async (key: AppKey) => {
    setAdding(key);
    try {
      const e = (await api.catalog()).find((x) => x.packageId === APP[key].id && x.source === "local");
      if (!e) { toast(`${APP[key].name} is not in this Mini's Library.`, { icon: "warn" }); return; }
      const asks = (e as { manifest?: { capabilities?: InstallTarget["asks"] } }).manifest?.capabilities;
      setFlow({ source: installSource(e), name: e.name, icon: e.icon, category: e.category, version: e.version, ...(asks ? { asks } : {}) });
    } catch (e) { toast(explain(e), { icon: "warn" }); }
    finally { setAdding(null); }
  };
  const chooseFolder = () => {
    const id = activeWorkspaceId.peek();
    if (!id) return;
    if (isPersonalWorkspaceId(id)) { workspaceEdit.value = { id, kind: "folder" }; return; }
    // A team workspace's folder is chosen in Settings; the files wait here for the person to come back.
    closeBringIn(true);
    openCore("settings", "", { section: "workspaces", edit: id, focus: "folder", n: Date.now() });
    toast("Your files wait here", { icon: "file", action: "Continue", onAction: () => openBringIn(), ttl: 60_000 });
  };

  const drop = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault(); setOver(false);
    addToBringIn(readDropped(e.dataTransfer));
  };
  const dragOver = (e: DragEvent) => { if (!e.dataTransfer?.types.includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!over) setOver(true); };
  const dragLeave = (e: DragEvent) => { const to = e.relatedTarget as Node | null; if (!to || !(e.currentTarget as HTMLElement).contains(to)) setOver(false); };

  const need = held.map(needs).find(Boolean);
  const done = list.length > 0 && !looking && !ready.length && !held.length;
  const primary = !list.length ? <Button kind="primary" onClick={() => picker.current?.click()}>Choose files</Button>
    : done ? <Button kind="primary" onClick={() => closeBringIn()}>{list.some((r) => r.state === "done") ? "Done" : "Close"}</Button>
    : !ready.length && need ? ("app" in need ? <Button kind="primary" disabled={adding !== null} onClick={() => void addApp(need.app)}>{`Add ${APP[need.app].name}`}</Button> : <Button kind="primary" onClick={chooseFolder}>Choose a folder</Button>)
    : <Button kind="primary" disabled={busy || !ready.length} onClick={() => void go()}>
        {busy ? "Bringing it in…" : quiet.length ? (quiet.length === 1 ? placeOf(quiet[0] as Row)?.verb : `Bring in ${files(quiet.length)}`) : looks[0] ? placeOf(looks[0])?.verb : "Looking…"}
      </Button>;

  if (flow) return <InstallFlow target={flow} tree={contexts.value ?? undefined} toast={(t) => toast(t, { icon: "check" })}
    onClose={() => { if (flow.row) setRow(flow.row, { state: "ready" }); setFlow(null); }}
    onDone={() => { const row = flow.row; setFlow(null); void refreshApps(); if (row) { setRow(row, { state: "done", note: "Added to your apps." }); if (rows.peek().length === 1) closeBringIn(); } }} />;

  // The folder dialog is asked for from here: one dialog at a time, and this one is there again when it closes.
  if (workspaceEdit.value) return null;

  return (
    <Dialog title="Bring something in" sub="Mini says what each file is and where it goes. You decide." width={560} onClose={() => { if (!busy) closeBringIn(); }}
      footer={<>
        {!list.length && <Button class="bi-more" onClick={() => folderPicker.current?.click()}>Choose a folder</Button>}
        {list.length > 0 && !done && <Button class="bi-more" onClick={() => picker.current?.click()} disabled={busy}>Choose more</Button>}
        {!done && <Button onClick={() => closeBringIn()} disabled={busy}>{list.some((r) => r.state === "done") ? "Close" : "Cancel"}</Button>}
        {primary}
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the keyboard path is the Choose files button */}
      <div class="bi" data-over={over ? "" : undefined} data-testid="bring-in" onDragOver={dragOver} onDragLeave={dragLeave} onDrop={drop}>
        <input ref={picker} type="file" multiple hidden tabIndex={-1} aria-hidden="true" data-bring-in-files
          onChange={(e) => { const el = e.currentTarget, got = Array.from(el.files ?? []); el.value = ""; if (got.length) addToBringIn({ files: got, folders: [] }); }} />
        <input ref={folderPicker} type="file" hidden tabIndex={-1} aria-hidden="true" {...{ webkitdirectory: true }} data-bring-in-folder
          onChange={(e) => { const el = e.currentTarget, got = Array.from(el.files ?? [], (f) => ({ file: f, path: f.webkitRelativePath || f.name })); el.value = "";
            if (got[0]) addToBringIn({ files: [], folders: [{ name: got[0].path.split("/")[0] ?? "Folder", inside: async () => got }] }); }} />
        {!list.length ? (
          <div class="bi-zone">
            <Icon name="download" size={20} />
            <span class="bi-zone-t">{over ? "Let go to bring it in" : "Drop files or a folder here"}</span>
            <span class="bi-zone-s">PDFs, notes, tasks, calendars, contacts, tables, pictures, bookmarks, chats or passwords. An export from another app can stay a ZIP file.</span>
          </div>
        ) : (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
          <ul class="bi-list" role="list" aria-label="Files">
            {list.map((r) => <FileRow key={r.id} r={r} need={r.state === "ready" ? needs(r) : null} making={makes && r.state === "ready" && placeOf(r)?.id === "keep" && !needs(r) ? madeWords(place) : undefined} others={othersOf(r)} busy={busy} adding={adding} solo={list.length === 1}
              look={looks.includes(r) && list.length > 1 ? () => void go(r) : undefined} onAdd={(k) => void addApp(k)} onFolder={chooseFolder} />)}
          </ul>
        )}
        <span class="sr-only" role="status" aria-live="polite">{said(list, busy, only && makes && placeOf(only)?.id === "keep" ? madeWords(place) : "")}</span>
      </div>
    </Dialog>
  );
}

/** One line for a screen reader: what was found, then what was done. Never a file's contents. */
function said(list: readonly Row[], busy: boolean, making: string): string {
  if (!list.length || busy) return busy ? "Bringing files in" : "";
  if (list.some((r) => r.state === "looking")) return "";
  const ok = list.filter((r) => r.state === "done").length, bad = list.filter((r) => r.state === "failed").length;
  if (ok || bad) return [ok ? `${files(ok)} brought in` : "", bad ? `${files(bad)} not brought in` : ""].filter(Boolean).join(", ");
  return list.length === 1 && list[0] ? `${list[0].name}: ${list[0].words?.what ?? ""}. ${placeOf(list[0])?.will ?? ""}${making ? ` ${making}` : ""}` : `${files(list.length)} looked at`;
}

function FileRow({ r, need, making, others, busy, adding, solo, look, onAdd, onFolder }: { r: Row; need: Needs; /** The press also makes the folder: how that is said. */ making?: string; others: Other[]; busy: boolean; adding: AppKey | null; solo: boolean; look?: () => void; onAdd: (k: AppKey) => void; onFolder: () => void }) {
  const p = placeOf(r);
  const app = p?.app ? APP[p.app] : undefined;
  const settled = r.state === "done" || r.state === "failed";
  // The parts of one ZIP or folder all share its name, so each goes by what it is.
  const part = p && r.give && !r.file ? r.words?.what : undefined, title = part ?? r.name;
  return (
    <li class="bi-row" data-state={r.state} data-kind={r.found?.kind}>
      <span class="bi-icon">{r.state === "done" ? <Icon name="check" size={16} /> : r.state === "failed" ? <Icon name="warn" size={16} />
        : app && !need ? <AppIcon src={api.iconUrl(app.id)} size={24} fallback={r.words?.icon ?? "file"} /> : <Icon name={r.words?.icon ?? "file"} size={16} />}</span>
      <div class="bi-text">
        <span class="bi-name"><span class={part ? "bi-n bi-part" : "bi-n"} title={title}>{title}</span>{part ? <span class="bi-size bi-from" title={r.name}>{r.name}</span> : r.file && <span class="bi-size num">{bytes(r.file.size)}</span>}</span>
        <span class="bi-will">
          {r.state === "looking" ? "Looking at it…" : settled ? r.note : r.state === "working" ? "Working on it…"
            : <>{part ? null : p ? <b>{r.words?.what}. </b> : r.words?.what}{need && p?.unsure ? "Mini is not sure which app this is for. " : null}{need ? ("app" in need ? `It goes to ${APP[need.app].name}, which is not added yet.` : "It goes in this workspace's folder, and you have not chosen one yet.") : making ? `${p?.will} ${making}` : p?.will}</>}
        </span>
        {r.state === "ready" && !busy && (others.length > 0 || need || look || making) && <span class="bi-acts">
          {need && !solo && ("app" in need ? <LinkButton onClick={() => onAdd(need.app)}>{adding === need.app ? "Opening…" : `Add ${APP[need.app].name}`}</LinkButton> : <LinkButton onClick={onFolder}>Choose a folder</LinkButton>)}
          {look && p && <LinkButton onClick={look}>{p.verb}</LinkButton>}
          {making && <LinkButton onClick={onFolder}>Use a folder I have</LinkButton>}
          {others.map((o) => <LinkButton key={o.pick} onClick={() => setRow(r.id, { pick: o.pick })}>{o.words}</LinkButton>)}
        </span>}
        {r.state === "done" && (r.open || r.undo) && <span class="bi-acts">
          {r.open && <LinkButton onClick={() => { closeBringIn(); r.open?.go(); }}>{r.open.label}</LinkButton>}
          {r.undo && <LinkButton onClick={() => { r.undo?.(); dropRow(r.id); }}>Undo</LinkButton>}
        </span>}
        {r.state === "failed" && (r.file || r.give) && <span class="bi-acts"><LinkButton onClick={() => setRow(r.id, { state: "ready", note: undefined })}>Try again</LinkButton></span>}
      </div>
      {!settled && r.state !== "working" && <IconButton icon="x" size={13} label={`Leave out ${title}`} disabled={busy} onClick={() => dropRow(r.id)} />}
    </li>
  );
}

