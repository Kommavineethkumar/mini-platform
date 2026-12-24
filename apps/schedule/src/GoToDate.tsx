// The days on screen, in the header, and a press on them to go to any date: a day months away is one date to type, not many presses
// of the arrows.
import { useRef, useState } from "preact/hooks";
import { Button, Field, Icon, Popover } from "@mini/kit";
import { dateInput, dayOfInput } from "./form";

const WIDTH = 240;

export interface GoToDateProps {
  /** The days on screen, in words. */
  title: string;
  /** The day the field starts on. */
  day: number;
  open: boolean;
  setOpen: (open: boolean) => void;
  onGo: (day: number) => void;
}

export function GoToDate({ title, day, open, setOpen, onGo }: GoToDateProps) {
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); button.current?.focus({ preventScroll: true }); };
  const at = open ? button.current?.getBoundingClientRect() : undefined;
  return (
    <>
      <h1 class="range">
        <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} title="Go to a date (G)" onClick={() => setOpen(!open)}>
          <span aria-live="polite">{title}</span><Icon name="down" size={11} />
        </button>
      </h1>
      {open && <Popover x={at?.left ?? 0} y={(at?.bottom ?? 0) + 4} width={WIDTH} label="Go to a date" role="dialog" onClose={close}>
        <DateForm day={day} onGo={(to) => { close(); onGo(to); }} />
      </Popover>}
    </>
  );
}

function DateForm({ day, onGo }: { day: number; onGo: (day: number) => void }) {
  const [date, setDate] = useState(() => dateInput(day));
  const [tried, setTried] = useState(false);
  const to = dayOfInput(date);
  // A year that is only half typed ("0002") is no date a person means.
  const real = to !== null && new Date(to).getFullYear() >= 1900;
  const go = () => { setTried(true); if (real) onGo(to); };
  return (
    <form class="go-to-date" onSubmit={(e) => { e.preventDefault(); go(); }}>
      <Field label="Go to a date" type="date" value={date} onInput={setDate} error={tried && !real ? "Choose a real day." : undefined} />
      <Button type="submit" kind="primary">Go</Button>
    </form>
  );
}
