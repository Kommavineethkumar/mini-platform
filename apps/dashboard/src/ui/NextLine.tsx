// The line beside the greeting: what comes next today (core/nextUp.ts). Read when the Dashboard comes on screen and once a minute
// while it is there. Without Schedule, with nothing more today, or while someone else may be looking, there is no line.
import { useEffect, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { AppSource } from "../core/briefing";
import { nextUp, saidByTile } from "../core/nextUp";
import { useStore } from "./ctx";
import { audience, redact } from "./Redacted";

export function NextLine({ id }: { id: string }) {
  const store = useStore();
  void audience.value; // subscribe: the redaction below reads the current audience
  const now = store.minute.value, away = store.hiddenSince.value !== null, off = away || saidByTile(store.doc.value);
  const schedule = store.decls.value.length;
  const [read, setRead] = useState<AppSource | null>(null);
  useEffect(() => {
    if (off) return;
    let live = true;
    void store.readNext().then((s) => { if (live) setRead(s); });
    return () => { live = false; };
  }, [store, now, off, schedule]);
  if (off || !read?.data || redact(read.data, read.privacy).level !== "full") return null;
  const next = nextUp(read.data, now);
  if (!next) return null;
  const { join } = next;
  return (
    <div class="g-next" data-soon={next.soon ? "" : undefined}>
      <button type="button" class="g-next-b" title="Open it in Schedule" onClick={() => store.open(next.open)}>
        <Icon name="cal" size={13} /><span class="g-next-t"><span class="g-next-w">{next.when}:</span> {next.title}</span>{next.at && <span class="g-next-at num"><span class="sr">, </span>{next.at}</span>}
      </button>
      {join && <Button size="sm" kind="ghost" icon="present" label={`${join.label}: ${next.title}`} onClick={() => void store.runAction(id, join)}>{join.label}</Button>}
    </div>
  );
}
