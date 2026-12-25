// "What did you take from it?": what teammates took from the page, and room for one's own, before anything goes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, TextArea } from "@mini/kit";
import { teamPageName } from "../core/teamPages";
import { TAKE_MAX, cleanTake } from "../core/teamTakes";
import { useOcclusion } from "../tabActions";
import { teamPlace, teamTakes } from "../teamPages";
import { myTake, removeTake, saveTake, teamTakeAsk } from "../teamTakes";
import { useFocusBack } from "./focusFell";
import { Scrolls } from "./Scrolls";
import "./TeamPages.css";

export function TeamTakeDialog() {
  const ask = teamTakeAsk.value;
  return ask && <Ask key={ask.page.id} {...ask} />;
}

function Ask({ page }: NonNullable<typeof teamTakeAsk.value>) {
  useOcclusion(true, "team-take");
  // As it was when the dialog opened: what the person types is never replaced from under them.
  const mine = useRef(myTake(page.id)).current;
  const [text, setText] = useState(mine?.take ?? "");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const pressed = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector("textarea")?.focus(); }, []);
  const close = () => { if (!pressed.current) teamTakeAsk.value = null; };
  const run = async (change: () => Promise<string | null>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError("");
    const sorry = await change();
    pressed.current = false;
    if (sorry) { setBusy(false); setError(sorry); } else teamTakeAsk.value = null;
  };
  const others = (teamTakes.value[page.id] ?? []).filter((t) => !t.mine), empty = !cleanTake(text);
  const save = () => { if (!empty) void run(() => saveTake(page, text)); };
  return (
    <Dialog title={mine ? "Edit your takeaway" : "What did you take from it?"} sub={`Everyone in ${teamPlace.value.name} sees it under the page.`} width={420} typed={[text]} onClose={close}
      footer={<>
        {mine && <Button kind="danger" disabled={busy} onClick={() => void run(() => removeTake(page))}>Remove</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || empty} onClick={save}>{mine ? "Save" : "Share"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for Share; the button itself is in the footer */}
      <div ref={body} class="tp-ask" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); save(); } }}>
        <p class="tl-page tp-small"><b dir="auto">{teamPageName(page)}</b></p>
        {others.length > 0 && (
          <Scrolls as="ul" class="ts-has" label="What teammates took from it" of={others.length}>
            {others.map((o) => <li key={o.id} dir="auto"><b>{o.by.name || "A teammate"}</b>{": "}{o.take}</li>)}
          </Scrolls>
        )}
        <TextArea label="Your takeaway" value={text} onInput={setText} rows={3} maxLength={TAKE_MAX} disabled={busy} placeholder="Book before 5 March, it doubles after" hint="A sentence or two, for whoever has no time to read it." />
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
