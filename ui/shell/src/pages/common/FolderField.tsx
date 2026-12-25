// A field for a folder's full path: typed or pasted, or picked with Browse in the system's own dialog where Mini has one
// (state/pickFolder.ts). Saving is the form's; picking only fills the field.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, tidyPath } from "@mini/kit";
import { canPickFolder, pickFolder } from "../../state/pickFolder";
import { pathExample, typedPath } from "../../state/typedPath";

export function FolderField({ label, value, onInput, error, hint, onEnter, autoFocus, disabled, example = "~/projects/mini" }: {
  label: string; value: string; onInput: (path: string) => void; error?: string; hint?: string; onEnter?: () => void; autoFocus?: boolean; disabled?: boolean;
  /** A path like the one to type, as a grey example. */
  example?: string;
}) {
  const [open, setOpen] = useState(false);
  // The dialog may outlive the form: what is picked for a form that has closed goes nowhere.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const browse = async () => {
    if (open) return;
    setOpen(true);
    const path = await pickFolder();
    if (!here.current) return;
    setOpen(false);
    if (path) onInput(tidyPath(path));
  };
  return (
    <Field label={label} value={value} onInput={(v) => onInput(typedPath(v))} mono error={error} placeholder={pathExample(example)} hint={hint} onEnter={onEnter} autoFocus={autoFocus} disabled={disabled}
      trailing={canPickFolder() ? <Button size="sm" label={`Browse for a folder: ${label.replace(/ \(optional\)$/, "")}`} disabled={open || disabled} onClick={() => void browse()}>Browse…</Button> : undefined} />
  );
}
