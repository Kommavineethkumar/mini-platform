// Typing a new name in a row of Layers: a frame's name, or the words of a shape or a line. Enter or a press elsewhere keeps
// it, Escape leaves it as it was. The words are never selected for the person: Mini offers what it can do with selected text.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { cardOf } from "./cards";
import { thingOf } from "./things";
import { FRAME_NAME_MAX } from "./frameLabel";
import { kindName } from "./kinds";
import { isConnector, isKnown, MAX_TEXT, textOf, type Shape } from "./model";
import { ToolIcon } from "./toolIcons";

/** Whether a shape's words fit the one line of a row. A card's fields and words over several lines are typed on the board. */
export const inOneLine = (s: Shape | undefined): boolean => isKnown(s) && !cardOf(s) && !thingOf(s, false) && !(textOf(s) ?? "").includes("\n");

export function LayerRename({ shape, onDone }: { shape: Shape; /** What was there and what is now, null to leave it; `back`: the keyboard ended it, so the row takes the focus. */ onDone: (was: string, text: string | null, back: boolean) => void }) {
  const [was] = useState(() => textOf(shape) ?? "");
  const [text, setText] = useState(was);
  const field = useRef<HTMLInputElement>(null);
  const live = useRef({ text, onDone });
  live.current = { text, onDone };
  const ended = useRef(false);
  const end = (keep: boolean, back: boolean) => {
    if (ended.current) return;
    ended.current = true;
    live.current.onDone(was, keep ? live.current.text : null, back);
  };
  const endRef = useRef(end);
  endRef.current = end;
  useLayoutEffect(() => {
    const f = field.current;
    f?.focus();
    f?.setSelectionRange(f.value.length, f.value.length);
  }, []);
  // The row can go from under the field (the panel closes, a teammate deletes the shape): what was typed is not lost.
  useEffect(() => () => endRef.current(true, false), []);
  const kind = isConnector(shape) ? "Label" : kindName(shape.kind);
  return (
    <span class="layer-edit">
      <ToolIcon tool={shape.kind} />
      <input ref={field} class="inp layer-rename" aria-label={shape.kind === "frame" ? "Name of the frame" : isConnector(shape) ? "Label of the connector" : `Words of the ${kind.toLowerCase()}`} placeholder={kind}
        maxLength={shape.kind === "frame" ? FRAME_NAME_MAX : MAX_TEXT} value={text} onInput={(e) => setText(e.currentTarget.value)} onBlur={() => end(true, false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
          e.preventDefault();
          end(e.key === "Enter", true);
        }} />
    </span>
  );
}
