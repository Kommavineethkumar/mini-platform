// A file's name in a tight place. The end of a name says the most (its kind, and what tells it from its neighbours), so a long
// one gives way in its middle: "a-form-field-with…folder.tsx", not "a-form-field-with-a-lo…".
import type { ComponentChildren } from "preact";

/** Names up to this long are drawn whole and left to the row to cut, if it ever has to. */
const WHOLE = 20;

/** Where the part that always shows starts: the ending and the few letters before it. 0: draw the name as one piece. */
export function tailStart(name: string): number {
  if (name.length <= WHOLE) return 0;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 8 ? name.length - dot : 0;
  let at = name.length - Math.max(8, ext + 5);
  // Never between the two halves of one character (an emoji).
  if (/[\uDC00-\uDFFF]/.test(name[at] ?? "")) at--;
  return at;
}

/** `part`: how a piece of the name is drawn (its matched letters marked), given where it starts. */
export function FileName({ name, part = (text) => text }: { name: string; part?(text: string, at: number): ComponentChildren }) {
  const at = tailStart(name);
  if (!at) return <>{part(name, 0)}</>;
  return <span class="fn"><span class="fn-a">{part(name.slice(0, at), 0)}</span><span class="fn-z">{part(name.slice(at), at)}</span></span>;
}
