// Taking recipes out as a file: all of them or the one that is open, as a file that Cookbook and other recipe apps read, or as
// Markdown to read and print.
import { dayStamp, fileTitle, saveJson, saveMarkdown, saveZip, uniqueNames } from "@mini/bring";
import { zipFile } from "@mini/bring/zip";
import { BusyButton, Button, Dialog, ErrorNote, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import type { DishRow } from "./dish";
import { type DishFile, recipeMarkdown, recipesJson } from "./recipeFile";
import { counted } from "./sentences";

const PART = 50;
type Kind = "json" | "markdown";
const ABOUT: Record<Kind, string> = {
  json: "Holds everything. Cookbook reads it back as it was, and most recipe apps can read it too.",
  markdown: "Text that is easy to read and print.",
};

export function ExportDialog({ dishes, dish, desk, onClose }: { dishes: DishRow[]; dish?: { id: string; name: string }; desk: Desk; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>("json"), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const ids = dish ? [dish.id] : dishes.map((d) => d.id);
  async function save(): Promise<void> {
    setBusy(true); setError("");
    try {
      const all: DishFile[] = [];
      for (let i = 0; i < ids.length; i += PART) all.push(...(await call("cookbook.dishes.export.v1", { ids: ids.slice(i, i + PART) })).dishes);
      const [one] = all, name = dish ? fileTitle(dish.name, "Recipe") : `Cookbook ${dayStamp()}`, unique = uniqueNames();
      const saved = kind === "json" ? saveJson(`${name}.json`, recipesJson(all)) : dish && one ? saveMarkdown(`${name}.md`, recipeMarkdown(one))
        : saveZip(`${name}.zip`, zipFile(all.map((d) => [`${unique(fileTitle(d.name, "Recipe"))}.md`, recipeMarkdown(d)])));
      if (!saved) throw new Error("This window could not save the file.");
      onClose();
      desk.tell(dish ? `Exported ${dish.name}.` : `Exported ${counted(all.length, "dish", "dishes")}.`);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={dish ? "Export recipe" : "Export recipes"} sub={dish?.name} width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Reading…" disabled={!ids.length} onClick={() => void save()}>{dish ? "Save recipe" : `Save ${counted(ids.length, "dish", "dishes")}`}</BusyButton></>}>
      <div class="bring-form">
        <div>
          <span class="lbl" aria-hidden="true">Kind of file</span>
          <Segmented kind="choice" label="Kind of file" value={kind} onChange={setKind} items={[{ value: "json", label: "For recipe apps" }, { value: "markdown", label: "To read (Markdown)" }]} />
          <p class="bring-hint">{`${ABOUT[kind]}${kind === "markdown" && !dish ? " One file for each dish, in a ZIP." : ""}`}</p>
        </div>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
