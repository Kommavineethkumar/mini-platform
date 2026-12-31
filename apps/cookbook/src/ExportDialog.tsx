// Taking recipes out as a file: all of them or the one that is open, as a file that Cookbook and other recipe apps read, or as
// Markdown to read and print.
import { dayStamp, fileTitle, saveJson, saveMarkdown, saveZip, uniqueNames } from "@mini/bring";
import { zipFile, type ZipItem } from "@mini/bring/zip";
import { BusyButton, Button, Dialog, ErrorNote, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import type { DishRow } from "./dish";
import { jpegOf } from "./image";
import { type DishFile, recipeMarkdown, recipesJson } from "./recipeFile";
import { counted } from "./sentences";
import { photoOf } from "./usePhotos";

const PART = 50;
/** Photos in one file take no more than this, so that it can be read back. */
const PHOTOS_MAX = 150 * 1024 * 1024;
/** Several dishes as one file: by itself, or with the photos beside it in a ZIP. `left`: photos there was no room for. */
export async function dishesFile(name: string, all: readonly DishFile[], photo: (id: string) => Promise<string | null> = photoOf, max = PHOTOS_MAX): Promise<{ name: string; zip: Uint8Array<ArrayBuffer> | null; json: unknown; left: number }> {
  const items: ZipItem[] = [], at = new Map<DishFile, string>(), unique = uniqueNames();
  let room = max, left = 0;
  for (const d of all) {
    const url = d.photo ? await photo(d.photo) : null;
    if (!url) continue;
    const bytes = jpegOf(url), path = `Photos/${unique(fileTitle(d.name, "Recipe"))}.jpg`;
    if (bytes.length > room) { left++; continue; }
    room -= bytes.length;
    items.push([path, bytes]); at.set(d, path);
  }
  const json = recipesJson(all, (d) => at.get(d));
  return { name: `${name}.${items.length ? "zip" : "json"}`, zip: items.length ? zipFile([[`${name}.json`, `${JSON.stringify(json, null, 2)}\n`], ...items]) : null, json, left };
}
type Kind = "json" | "markdown";
const ABOUT: Record<Kind, string> = {
  json: "Holds everything. Cookbook reads it back as it was, and most recipe apps can read it too.",
  markdown: "Text that is easy to read and print.",
};

export function ExportDialog({ dishes, dish, desk, onClose }: { dishes: DishRow[]; dish?: { id: string; name: string }; desk: Desk; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>("json"), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const photos = (dish ? dishes.filter((d) => d.id === dish.id) : dishes).some((d) => d.photo);
  const ids = dish ? [dish.id] : dishes.map((d) => d.id);
  async function save(): Promise<void> {
    setBusy(true); setError("");
    try {
      const all: DishFile[] = [];
      for (let i = 0; i < ids.length; i += PART) all.push(...(await call("cookbook.dishes.export.v1", { ids: ids.slice(i, i + PART) })).dishes);
      const [one] = all, name = dish ? fileTitle(dish.name, "Recipe") : `Cookbook ${dayStamp()}`, unique = uniqueNames();
      // One dish has its photo in it. Several have theirs beside the list, in a ZIP.
      const own = one?.photo ? await photoOf(one.photo) : null, many = kind === "json" && !dish ? await dishesFile(name, all) : null;
      const saved = many ? (many.zip ? saveZip(many.name, many.zip) : saveJson(many.name, many.json)) : kind === "json" ? saveJson(`${name}.json`, recipesJson(all, () => own ?? undefined)) : dish && one ? saveMarkdown(`${name}.md`, recipeMarkdown(one))
        : saveZip(`${name}.zip`, zipFile(all.map((d) => [`${unique(fileTitle(d.name, "Recipe"))}.md`, recipeMarkdown(d)])));
      if (!saved) throw new Error("This window could not save the file.");
      onClose();
      desk.tell(dish ? `Exported ${dish.name}.` : `Exported ${counted(all.length, "dish", "dishes")}.${many?.left ? ` ${counted(many.left, "photo")} did not fit in the file. Export those dishes one by one to keep ${many.left === 1 ? "it" : "them"}.` : ""}`);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title={dish ? "Export recipe" : "Export recipes"} sub={dish?.name} width={440} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Reading…" disabled={!ids.length} onClick={() => void save()}>{dish ? "Save recipe" : `Save ${counted(ids.length, "dish", "dishes")}`}</BusyButton></>}>
      <div class="bring-form">
        <div>
          <span class="lbl" aria-hidden="true">Kind of file</span>
          <Segmented kind="choice" label="Kind of file" value={kind} onChange={setKind} items={[{ value: "json", label: "For recipe apps" }, { value: "markdown", label: "To read (Markdown)" }]} />
          <p class="bring-hint">{`${ABOUT[kind]}${kind === "markdown" && !dish ? " One file for each dish, in a ZIP." : ""}${!photos ? "" : kind === "markdown" ? " Photos are not in it." : dish ? " Its photo is in it." : " It is a ZIP, with the photos beside the recipes."}`}</p>
        </div>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
