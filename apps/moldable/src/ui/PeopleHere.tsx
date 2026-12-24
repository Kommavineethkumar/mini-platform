import { useRef, useState } from "preact/hooks";
import { Popover, PresenceStack } from "@mini/kit";
import type { CollabPeer } from "@mini/types";

const SHOWN = 4;

/** Who else is on the page. The rest of a crowd is a press away. */
export function PeopleHere({ people }: { people: CollabPeer[] }) {
  const root = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ x: number; y: number }>();
  if (!people.length) return null;
  const open = () => { const r = root.current?.getBoundingClientRect(); if (r) setAt({ x: r.left, y: r.bottom + 4 }); };
  return (
    <span ref={root} class="sf-people">
      <PresenceStack peers={people} max={SHOWN} onOverflow={open} />
      {at && people.length > SHOWN && (
        <Popover x={at.x} y={at.y} width={200} label="On this page" onClose={() => setAt(undefined)}>
          <ul class="sf-people-all">{people.map((p) => <li key={p.id}>{p.name}</li>)}</ul>
        </Popover>
      )}
    </span>
  );
}
