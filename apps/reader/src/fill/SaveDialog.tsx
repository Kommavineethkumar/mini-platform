// Before the copy is saved: its name and where it goes, whether others may still change the answers, and what is still open.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, LinkButton, Radio } from "@mini/kit";
import type { Field } from "./model";

export interface SaveFacts {
  name: string;
  /** The PDF has boxes, so there is a choice to make about them. */
  boxes: boolean;
  needed: Field[];
  /** Answers longer than their box can show. */
  tooLong: Field[];
  sign: boolean;
  signed: boolean;
  adobe: boolean;
  /** Some letters go in as a picture. */
  drawn: boolean;
}
export type Saved = { ok: true } | { ok: false; why: string };

export function SaveDialog({ facts, save, onField, onOpenCopy, onClear, onClose }: {
  facts: SaveFacts; save(flatten: boolean): Promise<Saved>; onField(f: Field): void; onOpenCopy(): void; onClear(): void; onClose(): void;
}) {
  const [flat, setFlat] = useState(false), [step, setStep] = useState<"ask" | "busy" | "done">("ask"), [why, setWhy] = useState("");
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const run = async () => {
    setStep("busy"); setWhy("");
    const r = await save(flat);
    if (!live.current) return;
    if (r.ok) setStep("done"); else { setWhy(r.why); setStep("ask"); }
  };
  if (step === "done") {
    return (
      <Dialog title="Your filled copy is ready" width={440} onClose={onClose} first=".fill-done"
        footer={<><Button kind="ghost" onClick={onClear}>Clear what I typed</Button><Button onClick={onOpenCopy}>Open the copy</Button><Button kind="primary" class="fill-done" onClick={onClose}>Done</Button></>}>
        <div class="fill-save" role="status">
          <p><b class="fill-name">{facts.name}</b> goes to your Downloads folder. The PDF you opened is unchanged.</p>
          <p class="labs-note">What you typed is still kept on this device, so you can change it and save again.</p>
        </div>
      </Dialog>
    );
  }
  const busy = step === "busy", { needed, tooLong } = facts;
  return (
    <Dialog title="Save a filled copy" width={440} onClose={busy ? undefined : onClose} first=".fill-save-now"
      footer={<><Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" class="fill-save-now" busy={busy} disabled={busy} onClick={() => void run()}>{busy ? "Saving…" : "Save a filled copy"}</Button></>}>
      <div class="fill-save">
        <p><b class="fill-name">{facts.name}</b> goes to your Downloads folder. The PDF you opened stays as it is.</p>
        {facts.boxes && <div role="radiogroup" aria-label="In the copy" class="fill-choice">
          <Radio name="fill-flat" checked={!flat} disabled={busy} onChange={() => setFlat(false)} label="Answers can still be changed" sub="The boxes stay boxes, in other PDF apps too." />
          <Radio name="fill-flat" checked={flat} disabled={busy} onChange={() => setFlat(true)} label="So nobody changes it" sub="Your answers become part of the page, as if printed." />
        </div>}
        {why && <p class="labs-problem" role="alert"><Icon name="warn" size={14} />{why}</p>}
        <ul class="fill-notes">
          {needed.length > 0 && <Note warn><b>{needed.length === 1 ? "A needed answer is empty" : `${needed.length} needed answers are empty`}:</b> {listOf(needed)}. <LinkButton size="inline" onClick={() => needed.slice(0, 1).forEach(onField)}>Go to {needed.length === 1 ? "it" : "the first"}</LinkButton></Note>}
          {tooLong.length > 0 && <Note warn><b>Too long for {tooLong.length === 1 ? "its box" : "their boxes"}:</b> {listOf(tooLong)}. The end will not show on paper. <LinkButton size="inline" onClick={() => tooLong.slice(0, 1).forEach(onField)}>Go to {tooLong.length === 1 ? "it" : "the first"}</LinkButton></Note>}
          {facts.sign && <Note>The place to sign is left empty for you.</Note>}
          {facts.signed && <Note warn>This PDF is signed already. That signature will not count on the copy, because the copy is changed.</Note>}
          {facts.adobe && <Note>The form also holds a version that only Adobe apps read. The copy leaves it out, so every app shows your answers.</Note>}
          {facts.drawn && <Note>Letters the PDF has no font for are drawn just as you see them.</Note>}
        </ul>
      </div>
    </Dialog>
  );
}
const listOf = (list: readonly Field[]) => `${list.slice(0, 4).map((f) => f.label).join(", ")}${list.length > 4 ? ` and ${list.length - 4} more` : ""}`;
const Note = ({ children, warn }: { children: ComponentChildren; warn?: boolean }) => <li data-warn={warn ? "" : undefined}><Icon name={warn ? "warn" : "info"} size={14} /><span>{children}</span></li>;
