// Local workspaces: create, rename, set folder, delete. They never leave this Mac.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, Pill, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { refreshContexts, switchContext } from "../../state";
import { current } from "../../state/environments";
import { useContexts } from "../common/data";
import { useAction } from "../common/hooks";
import { teamGaps } from "../common/teamLogic";
import { TeamWorkspace } from "../common/TeamWorkspace";
import { ConfirmDialog, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { SectionHead, RowMenu, Setting, SettingGroup } from "./SettingsUi";
import { folderPickFrom, validateWorkspace, type WsForm } from "./workspacesLogic";

type Local = { id: string; name: string; folder?: string };

export function Workspaces(props: PageProps) {
  const tree = useContexts();
  const [edit, setEdit] = useState<{ ws?: Local; pickFolder?: boolean } | undefined>();
  const [del, setDel] = useState<Local | undefined>();
  const act = useAction();
  const t = tree.data;
  // An app's "Choose folder" (Files with no folder, APP-FILES-07) opens this page on one workspace's folder field:
  // params {edit: <workspace id>, focus: "folder"}. Each such opening is taken once, when the workspaces are known.
  const pick = folderPickFrom(props.params);
  const [pickTaken, setPickTaken] = useState<string | undefined>();
  useEffect(() => {
    if (!pick || !t || pickTaken === pick.key) return;
    setPickTaken(pick.key);
    const ws = t.local.find((w) => w.id === pick.workspace);
    if (ws) setEdit({ ws, pickFolder: pick.folder });
  }, [pick?.key, t, pickTaken]);
  if (!t) return <><SectionHead title="Workspaces" sub="Your own workspaces. They never leave this Mac." /><Loading rows={3} /></>;
  const names = t.local.map((w) => w.name);

  return (
    <>
      <SectionHead title="Workspaces" sub="Your own workspaces. They never leave this Mac." />
      <SettingGroup id="local-workspaces" title="On this Mac">
        <Setting id="new-workspace" title="New workspace" sub="Keep a set of apps and layout together."
          help="A folder lets apps like the Editor and Terminal start there. Organisation workspaces are managed in Accounts and organisations."
          control={<Button icon="plus" onClick={() => setEdit({})}>New workspace</Button>} />
        {t.local.length === 0 ? <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><Empty icon="layers" title="No local workspaces" sub="Create one to keep a set of apps and layout together." action={<Button kind="primary" onClick={() => setEdit({})}>New workspace</Button>} /></div> : (
          t.local.map((w) => (
            <div class="set-row set-row-inline" data-setting={`workspace-${w.id}`}>
              <span style={{ color: "var(--muted)", display: "flex" }}><Icon name="layers" size={16} /></span>
              <div class="tx">
                <div class="ti">{w.name}</div>
                <div class="su mono">{w.folder ?? "No folder"}</div>
              </div>
              {t.active.workspace === w.id ? <Pill kind="ok" dot>Open</Pill> : <Button size="sm" onClick={() => void switchContext({ workspace: w.id })}>Open</Button>}
              <RowMenu label={`Workspace ${w.name}`} items={[
                { text: "Rename or set folder", icon: "edit", run: () => setEdit({ ws: w }) },
                { text: "Delete", icon: "trash", danger: true, run: () => { act.setError(undefined); setDel(w); } },
              ]} />
            </div>
          ))
        )}
      </SettingGroup>
      {teamGaps(t).map((g) => (
        <SettingGroup id={`team-${g.account.id}-${g.kind === "no-org" ? "org" : g.org.id}`} title={g.kind === "no-org" ? `Team on ${g.account.portalUrl.replace(/^https?:\/\//, "")}` : g.org.name}>
          <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><TeamWorkspace gap={g} onDone={() => props.toast("Team workspace created")} /></div>
        </SettingGroup>
      ))}

      {edit && <WorkspaceDialog ws={edit.ws} pickFolder={edit.pickFolder} names={names} onClose={() => setEdit(undefined)} onSaved={(msg) => { setEdit(undefined); props.toast(msg); void refreshContexts(); }} />}
      {del && (
        <ConfirmDialog title={`Delete ${del.name}?`} sub="Its saved layout is removed. Files in its folder are not touched." confirm="Delete workspace" danger busy={act.busy} error={act.error} onClose={() => setDel(undefined)}
          disabled={t.local.length <= 1}
          onConfirm={async () => { const ok = await act.run(() => api.deleteLocalWorkspace(del.id)); if (ok !== undefined) { setDel(undefined); props.toast("Workspace deleted"); await refreshContexts(); if (t.active.workspace === del.id) { const next = t.local.find((w) => w.id !== del.id); if (next) void switchContext({ workspace: next.id }); } } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>{t.local.length <= 1 ? "It is your only local workspace, so it cannot be deleted. Create another first." : "Apps installed just for this workspace stay installed for you."}</div>
        </ConfirmDialog>
      )}
    </>
  );
}

function WorkspaceDialog({ ws, pickFolder, names, onClose, onSaved }: { ws?: Local; pickFolder?: boolean; names: string[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState<WsForm>({ name: ws?.name ?? "", folder: ws?.folder ?? "" });
  const [errs, setErrs] = useState<ReturnType<typeof validateWorkspace>>({});
  // Opened to choose a folder: focus lands on the folder field (after the dialog has put focus on its first field).
  const folderBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pickFolder) folderBox.current?.querySelector("input")?.focus({ preventScroll: true }); }, []);
  const act = useAction();
  const save = async () => {
    const e = validateWorkspace(f, names, ws?.name);
    setErrs(e);
    if (Object.keys(e).length) return;
    const name = f.name.trim(), folder = f.folder.trim() || undefined;
    const ok = await act.run(() => (ws ? api.updateLocalWorkspace(ws.id, { name, folder }) : api.createLocalWorkspace(name, folder)));
    if (ok !== undefined) onSaved(ws ? (pickFolder && folder ? `Folder set for ${name}` : "Workspace updated") : `Workspace "${name}" created`);
  };
  return (
    <Dialog title={ws ? (pickFolder ? `Choose a folder for ${ws.name}` : "Edit workspace") : "New workspace"} width={480} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving..." : ws ? "Save" : "Create"}</Button></>}>
      <Field label="Name" value={f.name} onInput={(v) => setF({ ...f, name: v })} error={errs.name} autoFocus={!pickFolder} onEnter={save} placeholder="Mini planning" />
      <div ref={folderBox}><Field label="Folder (optional)" value={f.folder} onInput={(v) => setF({ ...f, folder: v })} mono error={errs.folder} placeholder="~/projects/mini" onEnter={pickFolder ? save : undefined} hint={current.value.kind === "remote" ? `Path on ${current.value.name}` : "Apps that work with files start in this folder."} /></div>
      <ErrorNote error={act.error} />
    </Dialog>
  );
}
