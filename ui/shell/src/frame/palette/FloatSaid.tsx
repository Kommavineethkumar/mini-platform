// The one line the floating launcher says before it closes by itself ("Added the task “Call Sam”"), over what it had on screen; or,
// while it stays, a line under the list. Typing goes on in the launcher, Enter and Escape close it, and it waits while it is
// pointed at or one of its buttons has the keyboard.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { keyIs } from "../picker/keys";
import { doneSaying, floatSaid, typeOn, type Said } from "./floating";
import "./floatSaid.css";

const SHORT_MS = 1600, READ_MS = 4500;
/** Handed over and not answered at once: until then there is nothing to say. */
const WAIT_MS = 250;
const isUndo = (s: Said): boolean => /^undo$/i.test(s.action?.label ?? "");

export function FloatSaid({ field }: { field: () => HTMLElement | null }) {
  const s = floatSaid.value, box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false), [slow, setSlow] = useState(false);
  const said = s && s !== "doing" ? s : null, covers = !!s && !said?.stays;
  useEffect(() => { if (covers) box.current?.focus(); }, [covers, s]);
  useEffect(() => { setSlow(false); if (s !== "doing") return; const t = setTimeout(() => setSlow(true), WAIT_MS); return () => clearTimeout(t); }, [s]);
  useEffect(() => { if (!s) setOver(false); }, [!s]);
  useEffect(() => {
    if (!said || over) return;
    const t = setTimeout(doneSaying, said.action || said.icon === "warn" || said.stays ? READ_MS : SHORT_MS);
    return () => clearTimeout(t);
  }, [said, over]);
  if (!s) return null;
  const leave = () => { const stayed = !!said?.stays; doneSaying(); if (stayed) field()?.focus(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leave(); return; }
    if (!covers || !said) return;
    if (isUndo(said) && keyIs("Mod+Z", e)) { e.preventDefault(); e.stopPropagation(); said.action?.run(); return; }
    if ((e.target as HTMLElement).closest("button")) return;
    // Enter held a moment too long is still the press that did it.
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) leave(); return; }
    // What is typed next belongs in the launcher: the key itself lands in its field.
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { typeOn(); field()?.focus(); }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes the keyboard from the field it covers, for Escape, Enter and typing on; its buttons do the rest.
    <div ref={box} class={covers ? "pal-said covers" : "pal-said"} tabIndex={-1} onKeyDown={onKeyDown} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}
      onFocusCapture={(e) => { if (e.target !== box.current) setOver(true); }} onBlurCapture={() => setOver(false)}>
      <div class="pal-said-line" role="status">
        {said ? <><Icon name={said.icon} size={covers ? 22 : 14} /><span>{said.text}</span></> : slow && <><Icon name="clock" size={22} /><span>Working on it…</span></>}
      </div>
      {said && (said.action || said.second) && <div class="pal-said-acts">
        {said.action && <Button size="sm" onClick={said.action.run}>{said.action.label}</Button>}
        {said.second && <Button size="sm" kind="ghost" onClick={said.second.run}>{said.second.label}</Button>}
      </div>}
    </div>
  );
}
