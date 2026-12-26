import { Button, Chip, ChipGroup, Dialog, TextArea } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { DIRECTIONS, type Direction, anotherName } from "../core/another";

// Try another way (Labs): the question Builder asks before it copies the open app. A direction chip fills the ask and names the
// copy; the box can be left empty to get a plain copy. The app that is open now is never changed. Closed by Escape or a press
// outside, the words wait for the next time; Cancel lets them go.

/** What was typed, and the direction it came from. */
export interface TypedAnother { ask: string; picked?: Direction }

export interface AnotherDialogProps {
  /** The open app's name. */
  name: string;
  /** What the version the copy starts from was asked for, when it is not the newest one. */
  from?: string;
  busy?: boolean;
  /** Where words typed and not used wait while the dialog is closed. Absent: they go with it. */
  typed?: { get: () => TypedAnother | undefined; set: (typed: TypedAnother | undefined) => void };
  onMake: (ask: string, direction?: Direction) => void;
  onClose: () => void;
}

export function AnotherDialog({ name, from, busy, typed, onMake, onClose }: AnotherDialogProps) {
  const [before] = useState(() => typed?.get());
  const [ask, setAsk] = useState(before?.ask ?? "");
  const [picked, setPicked] = useState<Direction | undefined>(before?.picked);
  const typedRef = useRef(typed);
  typedRef.current = typed;
  // Before the next key can close the dialog, not after the paint.
  useLayoutEffect(() => { typedRef.current?.set(ask.trim() ? { ask, ...(picked ? { picked } : {}) } : undefined); }, [ask, picked]);
  // A chip's ask is kept only while the box still says it; once the person writes their own, the copy goes by "another way".
  const direction = picked && ask === picked.ask ? picked : undefined;
  const choose = (d: Direction) => {
    if (direction?.id === d.id) { setPicked(undefined); setAsk(""); return; }
    setPicked(d); setAsk(d.ask);
  };
  return (
    <Dialog title="Try another way" width={440} onClose={onClose}
      sub={`Builder makes a copy called ${anotherName(name, direction)} and opens it. ${name || "This app"} stays as it is.`}
      footer={(
        <>
          <Button onClick={() => { typed?.set(undefined); onClose(); }}>Cancel</Button>
          <Button kind="primary" disabled={busy} onClick={() => onMake(ask.trim(), direction)}>{ask.trim() ? "Make the copy and ask" : "Make the copy"}</Button>
        </>
      )}>
      {from && <p class="bd-another-from muted small">Starts from the version made when you asked: {from}</p>}
      <ChipGroup class="bd-another-ways" label="Directions to try">
        {DIRECTIONS.map((d) => (
          <Chip key={d.id} size="sm" pressed={direction?.id === d.id} onClick={() => choose(d)}>{d.label}</Chip>
        ))}
      </ChipGroup>
      <TextArea label="What should be different? (optional)" value={ask} rows={3} onInput={setAsk}
        placeholder="For example: make it a weekly planner instead of a list" />
    </Dialog>
  );
}
