// Personal workspaces: create, rename, set folder, remove (keeping or deleting its data, flow ACC-08), add a kept one back.
// They never leave this computer. Team workspaces are managed in Accounts; here each can have a folder on this computer (D104).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, Pill, tidyPath } from "@mini/kit";
import { api } from "../../api/client";
import { contexts, refreshContexts, switchContext } from "../../state";
import { current } from "../../state/environments";
import { addedBackText, BOTH_TEXT, CHOICE_TEXT, deleteConfirmed, keptSub, removedText, type RemoveChoice } from "../../state/keptWorkspaces";
import { addBackWorkspace, forgetKept, keptWorkspaces, removeLocalWorkspace, restoreKept } from "../../state/keptWorkspacesStore";
import { workspaceEdit } from "../../state/workspaceEdit";
import { useContexts } from "../common/data";
import { humanError } from "../common/errors";
import { useAction } from "../common/hooks";
import { FolderField } from "../common/FolderField";
import { teamGaps } from "../common/teamLogic";
import { TeamWorkspace } from "../common/TeamWorkspace";
import { ConfirmDialog, Loading } from "../common/ui";
import { shellToast, type PageProps } from "../common/shell";
import { LongList } from "./LongList";
import { Choice, ChoiceGroup, SectionHead, RowMenu, Setting, SettingGroup } from "./SettingsUi";
import { folderError, folderPickFrom, teamFolderRows, validateWorkspace, type TeamFolderRow, type WsForm } from "./workspacesLogic";

type Local = { id: string; name: string; folder?: string };

export function Workspaces(props: PageProps) {
  const tree = useContexts();
  const [edit, setEdit] = useState<{ ws?: Local; pickFolder?: boolean } | undefined>();
  const [team, setTeam] = useState<TeamFolderRow | undefined>();
  const [del, setDel] = useState<Local | undefined>();
  const t = tree.data;
  const environment = current.value;
  const remote = environment.kind === "remote" ? environment.name.trim() || "the remote computer" : undefined;
  const host = remote ?? "this computer";
  const subtitle = remote ? `Your own workspaces on ${remote}.` : "Your own workspaces. They never leave this computer.";
  // An app's "Choose folder" (Files with no folder, APP-FILES-07) opens this page on one workspace's folder field:
  // params {edit: <workspace id>, focus: "folder"}. Each such opening is taken once, when the workspaces are known.
  const pick = folderPickFrom(props.params);
  const [pickTaken, setPickTaken] = useState<string | undefined>();
  useEffect(() => {
    if (!pick || !t || pickTaken === pick.key) return;
    setPickTaken(pick.key);
    const ws = t.local.find((w) => w.id === pick.workspace);
    if (ws) setEdit({ ws, pickFolder: pick.folder });
    else if (pick.folder) setTeam(teamFolderRows(t).find((w) => w.id === pick.workspace));
  }, [pick?.key, t, pickTaken]);
  if (!t) return <><SectionHead title="Workspaces" sub={subtitle} /><Loading rows={3} /></>;
  const names = t.local.map((w) => w.name);
  const teams = teamFolderRows(t);

  return (
    <>
      <SectionHead title="Workspaces" sub={subtitle} />
      <SettingGroup id="local-workspaces" title={`On ${host}`}>
        <Setting id="new-workspace" title="New workspace" sub="Keep a set of apps and layout together."
          help="A folder lets apps like the Editor and Terminal start there. Team workspaces are managed in Accounts and organisations."
          control={<Button icon="plus" onClick={() => setEdit({})}>New workspace</Button>} />
        {t.local.length === 0 ? <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><Empty icon="layers" title="No personal workspaces" sub="Create one to keep a set of apps and layout together." /></div> : (
          <LongList rows={t.local} idOf={(w) => w.id} words={(w) => `${w.name} ${w.folder ? tidyPath(w.folder) : ""}`} noun={["workspace", "workspaces"]} stays={(w) => w.id === t.active.workspace}>{(w) => (
            <div class="set-row set-row-inline" data-setting={`workspace-${w.id}`}>
              <span style={{ color: "var(--muted)", display: "flex" }}><Icon name="layers" size={16} /></span>
              <div class="tx">
                <div class="ti">{w.name}</div>
                <div class={w.folder ? "su mono" : "su"}>{w.folder ? tidyPath(w.folder) : "No folder"}</div>
              </div>
              {t.active.workspace === w.id ? <Pill kind="ok" dot>Open</Pill> : <Button size="sm" onClick={() => void switchContext({ workspace: w.id })}>Open</Button>}
              <RowMenu label={`Workspace ${w.name}`} items={[
                { text: "Rename or set folder", icon: "edit", run: () => setEdit({ ws: w }) },
                { text: "Remove…", icon: "trash", danger: true, run: () => setDel(w) },
              ]} />
            </div>
          )}</LongList>
        )}
      </SettingGroup>
      {teams.length > 0 && (
        <SettingGroup id="team-folders" title={`Team folders on ${host}`} sub="Files, Editor and Terminal start in the folder you choose. To work on the same files, pick a shared drive or a repository.">
          <LongList rows={teams} idOf={(w) => w.id} words={(w) => `${w.name} ${w.org} ${w.folder ?? ""}`} noun={["team workspace", "team workspaces"]} stays={(w) => w.id === t.active.workspace}>{(w) => (
            <div class="set-row set-row-inline" data-setting={`team-folder-${w.id}`}>
              <span style={{ color: "var(--muted)", display: "flex" }}><Icon name="folder" size={16} /></span>
              <div class="tx">
                <div class="ti">{w.name} <span class="muted">{w.org}</span></div>
                <div class="su mono">{w.folder ?? "No folder"}</div>
              </div>
              <Button size="sm" label={`${w.folder ? "Change" : "Choose"} the folder for ${w.name}`} onClick={() => setTeam(w)}>{w.folder ? "Change" : "Choose folder"}</Button>
            </div>
          )}</LongList>
        </SettingGroup>
      )}
      <KeptWorkspaces toast={props.toast} />
      {teamGaps(t).map((g) => (
        <SettingGroup id={`team-${g.account.id}-${g.kind === "no-org" ? "org" : g.org.id}`} title={g.kind === "no-org" ? `Team on ${g.account.portalUrl.replace(/^https?:\/\//, "")}` : g.org.name}>
          <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><TeamWorkspace gap={g} onDone={() => props.toast("Team workspace created")} /></div>
        </SettingGroup>
      ))}

      {edit && <WorkspaceDialog ws={edit.ws} pickFolder={edit.pickFolder} names={names} onClose={() => setEdit(undefined)} onSaved={(msg) => { setEdit(undefined); props.toast(msg); void refreshContexts(); }} />}
      {team && <TeamFolderDialog key={team.id} ws={team} onClose={() => setTeam(undefined)} onSaved={(msg) => { setTeam(undefined); props.toast(msg); void refreshContexts(); }} />}
      {del && <RemoveWorkspaceDialog ws={del} only={t.local.length <= 1} onClose={() => setDel(undefined)} toast={props.toast} onRemoved={() => setDel(undefined)} />}
    </>
  );
}

/** The same two dialogs over whatever is open, for the sidebar's workspace menu (state/workspaceEdit.ts). */
export function WorkspaceEditDialog() {
  const e = workspaceEdit.value;
  const local = contexts.value?.local ?? [];
  // Held from when the dialog opened: its workspace leaves the list while the removal is still finishing.
  const [ws] = useState<Local | undefined>(() => local.find((w) => w.id === e?.id));
  const close = () => { workspaceEdit.value = null; };
  useEffect(() => { if (!ws) close(); }, []);
  if (!e || !ws) return null;
  return e.kind === "remove"
    ? <RemoveWorkspaceDialog ws={ws} only={local.length <= 1 && local[0]?.id === ws.id} onClose={close} toast={shellToast} onRemoved={close} />
    : <WorkspaceDialog ws={ws} pickFolder={e.kind === "folder"} names={local.map((w) => w.name)} onClose={close} onSaved={(msg) => { close(); shellToast(msg); void refreshContexts().then(() => { if (contexts.value?.local.find((w) => w.id === ws.id)?.folder) e.then?.(); }); }} />;
}

function WorkspaceDialog({ ws, pickFolder, names, onClose, onSaved }: { ws?: Local; pickFolder?: boolean; names: string[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState<WsForm>({ name: ws?.name ?? "", folder: tidyPath(ws?.folder ?? "") });
  const [errs, setErrs] = useState<ReturnType<typeof validateWorkspace>>({});
  // Opened to choose a folder: focus lands on the folder field (after the dialog has put focus on its first field).
  const folderBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pickFolder) folderBox.current?.querySelector("input")?.focus({ preventScroll: true }); }, []);
  const act = useAction();
  const save = async () => {
    const e = validateWorkspace(f, names, ws?.name);
    if (pickFolder && !ws?.folder && !f.folder.trim()) e.folder = "Choose a folder first.";
    setErrs(e);
    if (Object.keys(e).length) return;
    const name = f.name.trim(), folder = f.folder.trim() || undefined;
    // An emptied field takes the folder away: left out, the host would keep the old one.
    const cleared = !folder && !!ws?.folder;
    const ok = await act.run(() => (ws ? api.updateLocalWorkspace(ws.id, { name, folder: cleared ? null : folder }) : api.createLocalWorkspace(name, folder)));
    if (ok !== undefined) onSaved(ws ? (pickFolder && folder ? `Folder set for ${name}` : "Workspace updated") : `Workspace "${name}" created`);
  };
  return (
    <Dialog title={ws ? (pickFolder ? `Choose a folder for ${ws.name}` : "Edit workspace") : "New workspace"} width={480} onClose={onClose} typed={f}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving…" : ws ? "Save" : "Create"}</Button></>}>
      {/* Its name is not the question when a folder is. */}
      {!pickFolder && <Field label="Name" value={f.name} onInput={(v) => setF({ ...f, name: v })} error={errs.name} autoFocus onEnter={save} placeholder="Mini planning" />}
      <div ref={folderBox}><FolderField label={pickFolder ? "Folder" : "Folder (optional)"} value={f.folder} onInput={(folder) => { setF((now) => ({ ...now, folder })); setErrs((now) => ({ ...now, folder: undefined })); }} error={errs.folder ?? (pickFolder ? errs.name : undefined)} onEnter={pickFolder ? save : undefined} hint={current.value.kind === "remote" ? `Path on ${current.value.name}` : "Apps that work with files start in this folder."} /></div>
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

/** The folder a team workspace has on this computer (D104). An empty field takes it away; the files stay where they are. */
function TeamFolderDialog({ ws, onClose, onSaved }: { ws: TeamFolderRow; onClose: () => void; onSaved: (msg: string) => void }) {
  const [folder, setFolder] = useState(ws.folder ?? "");
  const [err, setErr] = useState<string | undefined>();
  const act = useAction();
  const save = async () => {
    const e = folderError(folder);
    setErr(e);
    if (e || act.busy) return;
    const next = folder.trim() || null;
    if (next === (ws.folder ?? null)) { onClose(); return; }
    const r = await act.run(() => api.setTeamFolder(ws.context, next));
    if (r !== undefined) onSaved(next ? `Folder set for ${ws.name}` : `${ws.name} has no folder here now. The files are still there.`);
  };
  return (
    <Dialog title={`Choose a folder for ${ws.name}`} width={480} onClose={onClose} typed={folder}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving…" : "Save"}</Button></>}>
      <FolderField label="Folder" value={folder} onInput={setFolder} error={err} autoFocus onEnter={save}
        hint={current.value.kind === "remote" ? `Path on ${current.value.name}` : "Only on this computer. Your team doesn't see where it is, and Mini doesn't copy the files to them."} />
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

type Toast = PageProps["toast"];

/** Flow ACC-08: what happens to a removed workspace's data, keep (default, with Undo) or delete (after typing its name). */
function RemoveWorkspaceDialog({ ws, only, onClose, onRemoved, toast }: { ws: Local; only: boolean; onClose: () => void; onRemoved: () => void; toast: Toast }) {
  const [choice, setChoice] = useState<RemoveChoice>("keep");
  const [typed, setTyped] = useState("");
  const act = useAction();
  const ready = !only && (choice === "keep" || deleteConfirmed(typed, ws.name));
  const remove = async () => {
    if (!ready || act.busy) return;
    const r = await act.run(() => removeLocalWorkspace(ws, choice));
    if (r === undefined) return;
    onRemoved();
    const kept = r.kept;
    if (!kept) { toast(removedText("delete", ws.name)); return; }
    toast(removedText("keep", ws.name), {
      label: "Undo",
      run: () => {
        addBackWorkspace(kept.key, { open: r.wasOpen })
          .then((b) => toast(addedBackText(kept.name, b.name, b.folderGone)))
          .catch((e) => toast(humanError(e), undefined, "error"));
      },
    });
  };
  return (
    <ConfirmDialog title={`Remove “${ws.name}”?`} sub={only ? undefined : "Choose what happens to its data."} confirm={choice === "delete" ? "Remove and delete data" : "Remove workspace"} danger
      busy={act.busy} error={act.error} onClose={onClose} disabled={!ready} onConfirm={() => void remove()}>
      {only ? <div style={{ fontSize: "var(--fs-body)" }}>It is your only personal workspace, so it cannot be removed. Create another first.</div> : (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          <ChoiceGroup label="What happens to its data" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
            {(["keep", "delete"] as const).map((c) => (
              <Choice key={c} name={`remove-${c}`} selected={choice === c} onClick={() => { setChoice(c); act.setError(undefined); }} title={CHOICE_TEXT[c].label} sub={CHOICE_TEXT[c].sub}
                lead={<span style={{ color: c === "delete" ? "var(--danger)" : "var(--muted)", display: "flex" }}><Icon name={c === "delete" ? "trash" : "folder"} size={16} /></span>} />
            ))}
          </ChoiceGroup>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{BOTH_TEXT}</div>
          {choice === "delete" && (
            <Field label={`Type “${ws.name}” to delete its data`} value={typed} onInput={setTyped} autoFocus onEnter={() => void remove()}
              hint="This cannot be undone." />
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}

/** Removed workspaces whose data is kept on this computer: Add back, or Forget (with Undo). Hidden when there are none. */
function KeptWorkspaces({ toast }: { toast: Toast }) {
  const list = keptWorkspaces.value;
  const [busy, setBusy] = useState<string | undefined>();
  if (!list.length) return null;
  const now = Date.now();
  const addBack = async (key: string, name: string) => {
    setBusy(key);
    try { const b = await addBackWorkspace(key); toast(addedBackText(name, b.name, b.folderGone), { label: "Open", run: () => void switchContext({ workspace: b.id }) }); }
    catch (e) { toast(humanError(e), undefined, "error"); }
    finally { setBusy(undefined); }
  };
  const forget = (key: string) => {
    const e = forgetKept(key);
    if (e) toast(`Forgot “${e.name}”. It cannot be added back now.`, { label: "Undo", run: () => restoreKept(e) });
  };
  return (
    <SettingGroup id="kept-workspaces" title="Removed, kept on this computer" sub="Their name, folder and layout, so you can add them back. Files in their folders were never touched.">
      <LongList rows={list} idOf={(e) => e.key} words={(e) => `${e.name} ${e.folder ?? ""}`} noun={["removed workspace", "removed workspaces"]}>{(e) => (
        <div class="set-row set-row-inline" data-setting={`kept-${e.key}`}>
          <span style={{ color: "var(--muted)", display: "flex" }}><Icon name="layers" size={16} /></span>
          <div class="tx">
            <div class="ti">{e.name}</div>
            <div class="su">{keptSub(e, now)}</div>
          </div>
          <Button size="sm" disabled={busy !== undefined} onClick={() => void addBack(e.key, e.name)}>{busy === e.key ? "Adding back…" : "Add back"}</Button>
          <RowMenu label={`Removed workspace ${e.name}`} items={[{ text: "Forget it", icon: "trash", danger: true, run: () => forget(e.key) }]} />
        </div>
      )}</LongList>
    </SettingGroup>
  );
}
