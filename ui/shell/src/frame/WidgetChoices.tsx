// The sheet behind "Choose what it shows…" (state/widgetOptions.ts): one row for each thing the app lets a person choose about its
// widget. A placed widget changes at once, with Undo; one more of the same widget is placed by the button, once it differs.
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, WidgetOptionRows, type WidgetOptionRowsProps } from "@mini/kit";
import { withWidgetOption, type WidgetOption } from "@mini/types";
import { explain } from "../api/client";
import { appById, failToast, toast } from "../state/store";
import { anotherTitle, askChoices, canChoose, choiceAsk, choose, optionsOf, placedAt, SAME_THERE, type ChoiceAsk } from "../state/widgetOptions";
import { addAnotherToSidebar, openWidgetTarget, sidebarWidgets } from "../state/widgets";
import { instanceKey } from "../state/widgetsModel";

type Input = Record<string, unknown> | undefined;

/** The kit's rows (the Dashboard's sheet has the same), asking the app as the shell does. Mounted anew for another app. */
function Rows({ app, options, input, onChange }: { app: string; options: readonly WidgetOption[]; input: Input; onChange: WidgetOptionRowsProps["onChange"] }) {
  return (
    <WidgetOptionRows appName={appById.value.get(app)?.manifest.name ?? "the app"} options={options} input={input} onChange={onChange}
      ask={(o, typed) => askChoices(app, o, input, typed).catch((e: unknown) => { throw new Error(explain(e)); })}
      onOpenApp={() => { choiceAsk.value = null; openWidgetTarget({ app }); }} />
  );
}

function PlacedChoices({ ask }: { ask: Extract<ChoiceAsk, { kind: "placed" }> }) {
  const w = placedAt(ask.place, ask.id);
  const [why, setWhy] = useState("");
  const close = () => { choiceAsk.value = null; };
  // Taken out, its app gone, or Mini began Presenting: the sheet has nothing it may show.
  const ok = !!w && canChoose(w);
  useEffect(() => { if (!ok) close(); }, [ok]);
  if (!w || !ok) return null;
  const app = appById.value.get(w.app)?.manifest;
  return (
    <Dialog title="Choose what it shows" sub={app?.widgets?.find((x) => x.id === w.widget)?.title} width={460} onClose={close} footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <Rows app={w.app} options={optionsOf(w)} input={w.input} onChange={(o, v) => setWhy(choose(ask.place, ask.id, o.id, v) ?? "")} />
      <ErrorNote error={why} />
    </Dialog>
  );
}

function AnotherChoices({ ask }: { ask: Extract<ChoiceAsk, { kind: "another" }> }) {
  const [input, setInput] = useState<Input>(undefined);
  const close = () => { choiceAsk.value = null; };
  const ok = canChoose(ask);
  useEffect(() => { if (!ok) close(); }, [ok]);
  if (!ok) return null;
  const options = optionsOf(ask);
  const title = appById.value.get(ask.app)?.manifest.widgets?.find((x) => x.id === ask.widget)?.title ?? "this widget";
  const key = instanceKey(ask.app, ask.widget, input);
  const same = sidebarWidgets.value.some((w) => instanceKey(w.app, w.widget, w.input) === key);
  const add = () => {
    try { addAnotherToSidebar({ app: ask.app, widget: ask.widget, size: ask.size, ...(input ? { input } : {}) }); } catch (e) { failToast(e); return; }
    close();
    toast(`${title} added to the sidebar`);
  };
  return (
    <Dialog title={anotherTitle(ask, title)} sub="Choose what this one shows." width={460} onClose={close}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={same} onClick={add}>Add to sidebar</Button></>}>
      <Rows app={ask.app} options={options} input={input} onChange={(o, v) => setInput(withWidgetOption(options, input, o.id, v))} />
      <p class="muted" role="status" style={{ margin: "var(--sp-2) 0 0", fontSize: "var(--fs-sm)" }}>{same ? SAME_THERE : ""}</p>
    </Dialog>
  );
}

export function WidgetChoices() {
  const ask = choiceAsk.value;
  if (!ask) return null;
  return ask.kind === "placed" ? <PlacedChoices key={`${ask.place}/${ask.id}`} ask={ask} /> : <AnotherChoices key={`${ask.app}/${ask.widget}`} ask={ask} />;
}
