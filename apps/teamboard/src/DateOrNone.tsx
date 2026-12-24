// A date that may be empty. The browser's own date box draws today's date in grey while it is empty, which reads as a date that is
// set, so an empty one says "No date" here. It is the same box: a press on it opens the same calendar, and the first
// digit or arrow key shows the date being typed. A date that is only half typed stays in sight.
import { useRef, useState } from "preact/hooks";
import { DateField } from "@mini/kit";
import "./dateOrNone.css";

const TYPES = /^([^\s]|Arrow(Up|Down|Left|Right)|Backspace|Delete)$/;

export function DateOrNone(props: Parameters<typeof DateField>[0]) {
  const box = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false);
  const none = !props.value && !typing;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the field inside is the control; this only watches it.
    <div ref={box} class="date-none" data-none={none ? "" : undefined}
      onKeyDown={(e) => { if (!props.disabled && TYPES.test(e.key) && !e.ctrlKey && !e.metaKey) setTyping(true); }}
      onFocusOut={() => setTyping(!!box.current?.querySelector("input")?.validity?.badInput)}>
      <DateField {...props} />
      {none && <span class="date-none-words" aria-hidden="true">No date</span>}
    </div>
  );
}
