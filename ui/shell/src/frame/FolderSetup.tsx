// "A folder for Personal": over the app that has no folder to work in (state/workspaceFolder.ts). One press makes it, and says
// before the press where it goes and what is put in it; the other way is a folder the person has already. The app underneath
// finds its folder as the keyboard comes back to it.
import "./folderSetup.css";
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon } from "@mini/kit";
import { useAction } from "../pages/common/hooks";
import { announce } from "../state/announce";
import { current } from "../state/environments";
import { folderPlace, folderSetup, makeFolder } from "../state/workspaceFolder";
import { workspaceEdit } from "../state/workspaceEdit";

export function FolderSetup() {
  const ask = folderSetup.value;
  const [place, setPlace] = useState<string | null>();
  const act = useAction();
  const of = ask?.id;
  useEffect(() => { let live = true; setPlace(undefined); if (of) void folderPlace(of).then((p) => { if (live) setPlace(p); }); return () => { live = false; }; }, [of]);
  if (!ask) return null;
  const { id, name, then } = ask;
  const close = () => { if (!act.busy) folderSetup.value = null; };
  const make = async () => {
    const done = await act.run(async () => { await makeFolder(id); return true; });
    if (!done) return;
    folderSetup.value = null;
    announce(`${name} has a folder now.`);
    then?.();
  };
  const own = () => { folderSetup.value = null; workspaceEdit.value = { id, kind: "folder", ...(then ? { then } : {}) }; };
  const host = current.value.kind === "remote" ? current.value.name.trim() || "the remote computer" : "this computer";
  return (
    <Dialog title={`A folder for ${name}`} sub="Your apps keep this workspace's files in it." width={460} onClose={close} first=".btn.primary"
      footer={<><Button onClick={own} disabled={act.busy}>Use a folder I have</Button><Button kind="primary" onClick={() => void make()} disabled={act.busy}>{act.busy ? "Making it…" : "Make a folder for me"}</Button></>}>
      <div class="fs-place">
        <span class="fs-icon" aria-hidden="true"><Icon name="folder" size={16} /></span>
        <div class="fs-text">
          <b class="mono">{place === null ? "In Mini's own folder" : place ?? "\u00a0"}</b>
          <span>Mini makes this folder on {host} and puts two short notes in it to start you off.</span>
        </div>
      </div>
      <ErrorNote error={act.error} />
    </Dialog>
  );
}
