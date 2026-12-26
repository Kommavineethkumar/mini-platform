// A new collection, or a new name and colour for one.
import { useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, RadioGroup } from "@mini/kit";
import { cleanName, HUES, MAX_NAME, nameTaken, pdfs, type Collection, type CollectionHue, type Library } from "./model";

const HUE_WORD: Record<CollectionHue, string> = { blue: "Blue", green: "Green", amber: "Amber", rose: "Red", violet: "Purple" };

export function CollectionForm({ library, collection, count, onSave, onClose }: { library: Library; collection?: Collection; /** PDFs that go into it. */ count: number; onSave(name: string, hue: CollectionHue): void; onClose(): void }) {
  const [name, setName] = useState(collection?.name ?? "");
  // The colour used least, so that two collections made one after the other differ.
  const [hue, setHue] = useState<CollectionHue>(collection?.hue ?? [...HUES].sort((a, b) => library.collections.filter((c) => c.hue === a).length - library.collections.filter((c) => c.hue === b).length)[0] ?? HUES[0]);
  const good = cleanName(name), taken = !!good && nameTaken(library, good, collection?.id);
  const save = () => { if (good && !taken) onSave(good, hue); };
  return (
    <Dialog title={collection ? "Change this collection" : "New collection"} sub={count ? `${pdfs(count)} will go into it.` : undefined} width={380} typed={[name, hue]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!good || taken} onClick={save}>{collection ? "Save" : "Make collection"}</Button></>}>
      <div class="lib-form">
        <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, MAX_NAME))} placeholder="Like Thesis or House" autoFocus onEnter={save} error={taken ? "You have a collection with this name." : undefined} />
        <div>
          <span class="lbl" id="lib-hue">Colour</span>
          {/* biome-ignore lint/a11y/useSemanticElements: a dot of colour in the kit's RadioGroup, which gives these buttons their keys */}
          <RadioGroup labelledBy="lib-hue" class="lib-hues">{HUES.map((h) => <button key={h} type="button" role="radio" class="lib-hue" data-hue={h} aria-checked={h === hue} aria-label={HUE_WORD[h]} title={HUE_WORD[h]} onClick={() => setHue(h)}>{h === hue && <Icon name="check" size={13} />}</button>)}</RadioGroup>
        </div>
      </div>
    </Dialog>
  );
}
