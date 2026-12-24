// ACC-14: "Save this workspace as a template" asks for the name before anything is saved. The field starts with the name
// the recipe would have got by itself (its apps, "Agent + Notes"), selected, so typing replaces it and Enter keeps it.
// Enter saves, Escape (or Cancel) saves nothing. A name another saved layout has is refused in words, as Rename does.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import { recipeNameProblem, recipeSaveOpen, saveRecipeNamed, savedLayouts, suggestRecipeName } from "../state/savedLayouts";
import { toast } from "../state/store";

export function RecipeSaveDialog() {
  const [name, setName] = useState(() => suggestRecipeName());
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  // Select the suggested name once the dialog has put focus in the field, so a typed name replaces it.
  useEffect(() => { box.current?.querySelector<HTMLInputElement>("input")?.select(); }, []);
  const close = () => { recipeSaveOpen.value = false; };
  const save = () => {
    const problem = recipeNameProblem(savedLayouts.value, name);
    if (problem) { setErr(problem); return; }
    const s = saveRecipeNamed(name);
    if (!s) { setErr("Nothing is open in this workspace to save."); return; }
    close();
    toast(`Saved “${s.name}” as a template. Start from it in the command bar.`, { icon: "check" });
  };
  return (
    <Dialog title="Save this workspace as a template" sub="Its apps and their arrangement, never their content, to start a new workspace from." width={420} onClose={close}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <div ref={box}>
        <Field label="Template name" value={name} onInput={(v) => { setName(v); setErr(""); }} autoFocus onEnter={save} error={err || undefined} />
      </div>
    </Dialog>
  );
}
