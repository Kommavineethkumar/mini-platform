// "Choose what it shows…" for one tile: the same rows, rules and words as for a widget in the sidebar (docs/CONTRACT.md § 3.7). A choice
// is saved at once in the tile's `input`, with Undo.
import { useEffect } from "preact/hooks";
import { Button, Dialog, WidgetOptionRows, type WidgetChoiceAnswer } from "@mini/kit";
import { readWidgetChoices, readWidgetMore, readWidgetNone, WIDGET_FIND_KEY, withWidgetOption, type WidgetOption } from "@mini/types";
import { asDashError } from "../client";
import { modal, useStore } from "./ctx";
import { canChooseTile, tileOptions } from "./tileChoice";

const close = () => { modal.value = null; };

export function ChoicesDialog({ id }: { id: string }) {
  const store = useStore(), inst = store.doc.value?.items.find((i) => i.id === id);
  // The tile is gone, or Mini began Presenting: the sheet has nothing it may show.
  const ok = !!inst && canChooseTile(store, inst);
  useEffect(() => { if (!ok) close(); }, [ok]);
  const decl = inst && store.decl(inst);
  if (!inst || !decl || !ok) return null;
  const options = tileOptions(store, inst), title = store.titleOf(inst);
  const ask = async (o: WidgetOption, typed?: string): Promise<WidgetChoiceAnswer> => {
    if (!o.from) return { list: [] };
    try {
      const out = await store.readOther(o.from, { ...inst.input, ...(typed ? { [WIDGET_FIND_KEY]: typed } : {}) });
      return { list: readWidgetChoices(out), none: readWidgetNone(out), more: readWidgetMore(out) };
    } catch (e) { throw new Error(asDashError(e).message); }
  };
  return (
    <Dialog title="Choose what it shows" sub={title} width={460} onClose={close} footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <WidgetOptionRows appName={decl.appName} options={options} input={inst.input} ask={ask} onOpenApp={() => { close(); store.open({ app: decl.appId }); }}
        onChange={(o, v) => { store.setSettings(id, withWidgetOption(options, inst.input, o.id, v)); store.did(`Changed what ${title} shows.`); }} />
    </Dialog>
  );
}
