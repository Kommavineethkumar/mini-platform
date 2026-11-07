// Install from file: the host reads the path, so the field takes a path on this Mac.
import { useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import { validatePackagePath } from "./paths";

export function FileDialog(props: { onClose: () => void; onInstall: (path: string) => void }) {
  const [path, setPath] = useState("");
  const [err, setErr] = useState<string | undefined>();
  const go = () => {
    const e = validatePackagePath(path);
    if (e) return setErr(e);
    props.onInstall(path.trim());
  };
  return (
    <Dialog title="Install from file" sub="Install a .minipkg you built or received. Mini shows its permissions first." width={500} onClose={props.onClose}
      footer={<><Button onClick={props.onClose}>Cancel</Button><Button kind="primary" onClick={go}>Continue</Button></>}>
      <Field label="Package path" value={path} onInput={(v) => { setPath(v); setErr(undefined); }} placeholder="/Users/you/builds/notes-1.0.0.minipkg" mono autoFocus onEnter={go}
        error={err} hint="The host reads this file from disk. Drag-and-drop is not supported yet." />
    </Dialog>
  );
}
