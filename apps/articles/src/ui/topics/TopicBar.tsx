// The topics over the lists: everything, or one topic at a time. It is there once the person has made a topic, never before.
import { IconButton, RadioGroup } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { Topics } from "./model";

export function TopicBar({ topics, now, counts, what, onPick, onEdit }: { topics: Topics; now: string | null; /** How much of each there is in this list; "" is everything. Absent where it is not known. */ counts?: ReadonlyMap<string, number>; /** What is counted, for a screen reader. */ what: string; onPick: (id: string | null) => void; onEdit: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [now]);
  const chip = (id: string | null, name: string, hue?: string) => {
    const n = counts?.get(id ?? "");
    return (
      // biome-ignore lint/a11y/useSemanticElements: a chip in the kit's RadioGroup, which gives these buttons their keys
      <button key={id ?? ""} type="button" role="radio" class="topic-chip" aria-checked={now === id} data-hue={hue} aria-label={n === undefined ? undefined : `${name}, ${n} ${what}`} onClick={() => onPick(id)}>
        {hue && <i class="topic-dot" aria-hidden="true" />}<span class="ell" dir="auto">{name}</span>{!!n && <span class="topic-n" aria-hidden="true">{n > 999 ? "999+" : n}</span>}
      </button>
    );
  };
  return (
    <div class="topic-bar">
      <div class="topic-chips" ref={box}>
        <RadioGroup label="Topic" class="topic-row">{[chip(null, "All"), ...topics.topics.map((t) => chip(t.id, t.name, t.hue))]}</RadioGroup>
      </div>
      <IconButton icon="edit" label="Edit topics" onClick={onEdit} />
    </div>
  );
}

/** The topics of a row, as dots with their names. */
export function TopicNames({ topics, ids }: { topics: Topics; ids: readonly string[] }) {
  return <>{topics.topics.filter((t) => ids.includes(t.id)).map((t) => <span key={t.id} class="topic-of" data-hue={t.hue}><i class="topic-dot" aria-hidden="true" /><span dir="auto">{t.name}</span></span>)}</>;
}
