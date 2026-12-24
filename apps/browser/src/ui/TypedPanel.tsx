// Keep what you type (Labs, `labsTyped`; docs/design/typed.md): the chip beside the address when words typed on this page before are
// not in their box any more, and what it opens: the words, the box they were in, when, and the ways on. Nothing goes into the page
// until the person presses Put it back.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, IconButton, ago } from "@mini/kit";
import { boxName, endWords, type KeptText, type Offer } from "../core/typed";
import { activeTab } from "../state";
import { copyAndToast } from "../tabActions";
import { holdTyped, notNow, putBack, putBackInList, readOne, remove } from "../typed";
import { quietToast } from "../live";
import { TYPED_LABEL, openTypedList, typedOffer, typedPanel } from "../typedGate";
import { Popup } from "./common";
import "./Typed.css";

export const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const copyTyped = (k: KeptText): Promise<boolean> => copyAndToast(k.text, "Copied", "Couldn't copy the words");
/** Delete one, with a way back for a moment. */
export async function deleteTyped(k: KeptText): Promise<boolean> {
  const ok = await remove([k.id]);
  if (ok) quietToast("Deleted what you typed", { label: "Undo", run: () => putBackInList(k) }); else quietToast("Couldn't delete that. Try again in a moment.");
  return ok;
}

export function TypedChip({ onOpen }: { onOpen(el: Element): void }) {
  const offer = typedOffer.value;
  if (!offer) return null;
  const says = `${TYPED_LABEL} on ${offer.host}`;
  return <Chip class="typed-chip" icon="edit" pressed={typedPanel.value?.tabId === offer.tabId} haspopup="dialog" label={says} title={says} onClick={(e) => onOpen(e.currentTarget as Element)}>{TYPED_LABEL}</Chip>;
}

export function TypedPanel() {
  const at = typedPanel.value, gone = !!at && activeTab.value?.id !== at.tabId;
  // Another tab came to the front: the words were for this one, and the panel doesn't come back with it.
  useEffect(() => { if (gone) typedPanel.value = null; }, [gone]);
  if (!at || gone) return null;
  return <Panel key={at.tabId} {...at} />;
}

const SHOWN = 4;
function Panel({ tabId, x, y }: { tabId: string; x: number; y: number }) {
  const offers = typedOffer.value?.tabId === tabId ? typedOffer.value.offers : [];
  const [texts, setTexts] = useState<Record<string, KeptText> | null>(null), acts = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => holdTyped(), []);
  useEffect(() => {
    let live = true;
    void Promise.all(offers.map((o) => readOne(o.kept.id))).then((all) => { if (live) setTexts(Object.fromEntries(all.flatMap((k) => (k ? [[k.id, k]] : [])))); });
    return () => { live = false; };
  }, []);
  const close = () => { if (typedPanel.peek()?.tabId === tabId) typedPanel.value = null; };
  // The last of them was deleted here: nothing is left to say.
  useEffect(() => { if (!offers.length) close(); }, [offers.length]);
  useLayoutEffect(() => { if (texts) acts.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus(); }, [!!texts]);
  if (!offers.length) return null;
  const back = offers.filter((o) => o.box), one = offers.length === 1 ? offers[0] : undefined, text = one && texts?.[one.kept.id];
  // The page is covered while this is open, so it goes first.
  const put = (list: readonly Offer[]) => { close(); void putBack(tabId, list.map((o) => o.kept.id)); };
  return (
    <Popup label={TYPED_LABEL} role="dialog" x={x} y={y} width={380} onClose={close}>
      <div class="ty">
        <div class="sec-title">{TYPED_LABEL}</div>
        <ul class={`ty-rows${one ? " ty-one" : ""}`} aria-label="What you typed here">
          {offers.slice(0, SHOWN).map((o) => {
            const k = texts?.[o.kept.id], name = boxName(o.kept.box);
            return (
              <li key={o.kept.id}>
                <div class="ty-head">
                  <span class="ty-name" dir="auto">{name}</span><span class="ty-when">{ago(o.kept.at)}</span>
                  {!one && k && <span class="ty-tools">
                    {o.box && <Button size="sm" kind="ghost" label={`Put back ${name}`} onClick={() => put([o])}>Put back</Button>}
                    <IconButton icon="copy" size={14} label={`Copy ${name}`} onClick={() => void copyTyped(k)} />
                    <IconButton icon="trash" size={14} label={`Delete ${name}`} onClick={() => void deleteTyped(k)} />
                  </span>}
                </div>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Words longer than the box are scrolled with the keyboard. */}
                <div class="ty-words" dir="auto" tabIndex={one ? 0 : undefined} role={one ? "group" : undefined} aria-label={one ? "The words" : undefined}>{k?.text ?? (texts ? "Couldn't read these words." : "")}</div>
                {!o.box && <p class="ty-note">Its box isn't on the page right now. Open it and look here again, or copy the words.</p>}
                {o.kept.end && <p class="ty-note">{endWords(o.kept, clock)}</p>}
              </li>
            );
          })}
        </ul>
        {offers.length > SHOWN && <Button size="sm" kind="ghost" class="ty-more" onClick={() => { close(); openTypedList(); }}>{`${offers.length - SHOWN} more in Things you typed`}</Button>}
        {texts && <div class="ty-acts" ref={acts}>
          {one ? <>
            {one.box && text && <Button size="sm" kind="primary" onClick={() => put([one])}>Put it back</Button>}
            {text && <Button size="sm" kind={one.box ? undefined : "primary"} onClick={() => { close(); void copyTyped(text); }}>Copy</Button>}
            {text && <Button size="sm" kind="ghost" onClick={() => void deleteTyped(text)}>Delete</Button>}
          </> : back.length > 1 && <Button size="sm" kind="primary" onClick={() => put(back)}>{back.length === offers.length ? "Put all back" : `Put ${back.length} back`}</Button>}
          <span class="ty-gap" />
          <Button size="sm" kind="ghost" onClick={() => { close(); notNow(offers); }}>Not now</Button>
        </div>}
      </div>
    </Popup>
  );
}
