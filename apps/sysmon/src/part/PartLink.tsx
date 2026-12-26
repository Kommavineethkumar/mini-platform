// A part's own name, wherever one is listed, is the way to its page: no button is added beside it.
import type { ComponentChildren } from "preact";
import "./link.css";

/** `from`: the control that was pressed, which gets the keyboard back. */
export type OpenPart = (name: string, from?: HTMLElement | null) => void;

export function PartLink({ part, open, children }: { /** Its name in the record. */ part: string; open: OpenPart; children?: ComponentChildren }) {
  return <button type="button" class="pt-link" data-part={part} title="See its memory, processor use and past" onClick={(e) => { e.stopPropagation(); open(part, e.currentTarget); }}>{children ?? part}</button>;
}
