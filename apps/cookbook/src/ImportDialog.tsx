// Bringing in recipes from files: choose them, see which dishes would be added and what is left out and why, then one button.
import { BringFiles, BringPreview, type BroughtFile, LastImport, refusalWords, useGiven } from "@mini/bring";
import { BusyButton, Button, Dialog, ErrorNote } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import { type DishRow, LIMITS, minutesText } from "./dish";
import { pictureFrom } from "./image";
import { behindWords, planRecipes, type Recipe } from "./recipeFile";
import { openRecipes, type Opened } from "./recipeOpen";
import { counted } from "./sentences";
import type { Actions } from "./worker";

/** What one call carries: 50 dishes, and well under the 2 MB a call may be. */
const PART = 50, PART_CHARS = 400_000;
const SHOWN = 6;
const photosWord = (n: number): string => counted(n, "photo");
const dishesWord = (n: number): string => counted(n, "dish", "dishes");
type Last = Actions["cookbook.import.last.v1"]["output"]["last"];

function partsOf(all: readonly Recipe[]): Recipe[][] {
  const out: Recipe[][] = [];
  let size = 0;
  for (const r of all) {
    const chars = JSON.stringify(r).length, last = out[out.length - 1];
    if (last && last.length < PART && size + chars <= PART_CHARS) { last.push(r); size += chars; } else { out.push([r]); size = chars; }
  }
  return out;
}

export function ImportDialog({ dishes, brought, desk, onClose }: { dishes: DishRow[]; /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; desk: Desk; onClose: () => void }) {
  const [file, setFile] = useState<{ names: string[]; read: Opened } | null>(null), [reading, setReading] = useState(false);
  const [last, setLast] = useState<Last>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [at, setAt] = useState("");
  const readLast = (): void => { call("cookbook.import.last.v1", {}).then((r) => setLast(r.last), () => { /* the line is only an offer */ }); };
  useEffect(readLast, []);
  const plan = useMemo(() => (file ? planRecipes(file.read.recipes, dishes.map((d) => d.name)) : null), [file, dishes]);
  const photos = plan && file ? plan.add.filter((r) => file.read.photos.has(r)).length : 0;
  const room = LIMITS.dishes - dishes.length, full = plan && plan.add.length > room;
  const problem = full ? `A cookbook holds up to ${LIMITS.dishes} dishes, and there is room for ${room > 0 ? room : "no"} more. Delete some you do not cook any more, or import a smaller file.` : "";

  async function choose(files: BroughtFile[]): Promise<void> {
    setError(""); setFile(null); setReading(true);
    try { setFile({ names: files.map((f) => f.file.name), read: await openRecipes(files) }); } catch (e) { setError(refusalWords(e)); }
    setReading(false);
  }
  useGiven(brought, (given) => { if (!busy) void choose(given); });
  async function run(): Promise<void> {
    if (!file || !plan || busy) return;
    setBusy(true); setError("");
    const [first = "a file"] = file.names, name = file.names.length > 1 ? `${file.names.length} files` : first;
    let id: string | undefined, added = 0, seen = 0, lost = 0;
    /** The recipe with its photo, made small and kept. One that cannot be read leaves the dish without, and is counted. */
    const withPhoto = async (r: Recipe): Promise<Recipe> => {
      const photo = file.read.photos.get(r);
      if (!photo) return r;
      setAt(`Adding photo ${++seen} of ${photos}…`);
      try { const made = await pictureFrom(await photo()); if (made) return { ...r, photo: (await call("cookbook.photo.keep.v1", made)).photo }; } catch { /* counted below */ }
      lost++;
      return r;
    };
    try {
      for (const plain of partsOf(plan.add)) {
        const part: Recipe[] = [];
        for (const r of plain) part.push(await withPhoto(r));
        const r = await call("cookbook.import.v1", { ...(id ? { import: id } : {}), name, dishes: part });
        id ??= r.import;
        added += r.added;
      }
      const done = id;
      onClose();
      await desk.refresh();
      desk.tell(`Added ${dishesWord(added)} from ${name}.${lost ? ` ${photosWord(lost)} could not be read.` : ""}`, done ? async () => { desk.tell((await call("cookbook.import.undo.v1", { import: done })).message); } : undefined);
    } catch (e) {
      setError(added ? `${dishesWord(added)} ${added === 1 ? "was" : "were"} added, then it stopped. ${words(e)}` : words(e));
      setBusy(false); setAt(""); readLast();
      await desk.refresh();
    }
  }
  async function takeBack(done: string): Promise<void> {
    setBusy(true);
    try { const r = await call("cookbook.import.undo.v1", { import: done }); onClose(); await desk.refresh(); desk.tell(r.message); } catch (e) { setError(words(e)); setBusy(false); }
  }

  const adds = plan && !problem ? plan.add.length : 0;
  return (
    <Dialog title="Import recipes" width={520} onClose={onClose} sub="From Paprika, Mealie, a saved recipe page or text files, or a file that Cookbook exported. You see what it would add before anything changes." footer={
      <>
        <Button onClick={onClose}>{plan && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={busy} busyLabel={at || "Adding…"} onClick={() => void run()}>{`Add ${dishesWord(adds)}`}</BusyButton>}
      </>
    }>
      <div class="bring-form">
        <BringFiles label="Recipe files" multiple accept=".paprikarecipes,.paprikarecipe,.json,.html,.htm,.md,.markdown,.txt,.zip" disabled={busy || reading} buttonLabel={file ? "Choose other files" : "Choose files"} fileNames={file?.names ?? []}
          hint={file ? undefined : "In Paprika, choose File, then Export, then the Paprika format. A recipe page works when you save it from your browser."} onFiles={(f) => void choose(f)} />
        {reading && <p class="muted" role="status">Reading…</p>}
        <ErrorNote error={error || problem} />
        {file && plan && (
          <BringPreview one="recipe" message={plan.add.length ? `${dishesWord(plan.add.length)} to add${photos ? `, with ${photosWord(photos)}` : ""}.` : "Nothing to add."}
            sample={plan.add.slice(0, SHOWN).map((r) => [r.name, [r.ingredients?.length ? counted(r.ingredients.length, "ingredient") : "", r.minutes ? minutesText(r.minutes) : ""].filter(Boolean).join(" · ")])}
            notes={[
              plan.add.length > SHOWN ? `And ${plan.add.length - SHOWN} more.` : "",
              plan.known ? `${dishesWord(plan.known)} with the same name ${plan.known === 1 ? "is already here, so it is" : "are already here, so they are"} not added again.` : "",
              plan.twice ? `${counted(plan.twice, "recipe")} ${plan.twice === 1 ? "has the name of another recipe in the file, so it is" : "have the name of another recipe in the file, so they are"} left out.` : "",
              file.read.cut ? "Notes longer than 5,000 characters are cut there." : "", behindWords(file.read),
            ]} left={file.read.left} />
        )}
        {(!file || error) && !reading && last && <LastImport what={dishesWord(last.dishes)} name={last.name} at={last.at} busy={busy} onTakeBack={() => void takeBack(last.id)} />}
      </div>
    </Dialog>
  );
}
