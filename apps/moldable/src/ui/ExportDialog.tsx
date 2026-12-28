// "Export to Builder…" when there is a result to go with the script or view: whether it goes along is the person's to say.
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog } from "@mini/kit";

interface Props {
  what: "script" | "view";
  onExport(withResult: boolean): void;
  onClose(): void;
}

export function ExportDialog({ what, onExport, onClose }: Props) {
  const [keep, setKeep] = useState(false);
  return (
    <Dialog title="Export to Builder" sub={`Builder makes an app from this ${what}.`} width={440} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => onExport(keep)}>Export</Button></>}>
      <Checkbox checked={keep} onChange={setKeep} label={what === "script" ? "Include this result as sample data" : "Include the data it shows as sample data"}
        sub="It is written into the app, so anyone you share the app with can read it. Left out, the app starts with made-up data of the same kind." />
    </Dialog>
  );
}
