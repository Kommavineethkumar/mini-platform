// Widgets on the lock screen (AK9): what state/lockWidgets.ts kept, drawn at the level the locked audience allows. Text nodes only;
// a bar stands where something private was. Nothing here is a button: a locked Mini has no working widget actions.
import { useEffect } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { RedactedWidget } from "@mini/types";
import { audienceContext } from "../state/audience";
import { lockFeed, lockLines, scrubLockFeed, viewLockWidget, type LockWidget } from "../state/lockWidgets";
import "./lockWidgets.css";

function Body({ out }: { out: RedactedWidget }) {
  if (out.level === "glance") return out.glance?.text ? <div class="lw-glance" data-tint={out.glance.tint}>{out.glance.text}</div> : null;
  const d = out.data;
  if (!d) return null;
  const lines = lockLines(d);
  const count = typeof d.count === "number" ? d.count : undefined;
  return (
    <div class="lw-lines">
      {lines.length > 0
        ? lines.map((l) => (l.text !== undefined ? <div class="lw-line">{l.text}</div> : <div class="lw-bar" aria-hidden="true" />))
        : <div class="lw-bar" aria-hidden="true" />}
      {d.redacted === true && <div class="lw-note">{count !== undefined ? `${count} ${count === 1 ? "item" : "items"}, hidden while locked` : "Hidden while locked"}</div>}
    </div>
  );
}

function Card({ w }: { w: LockWidget }) {
  const out = viewLockWidget(w, audienceContext.value);
  if (out.level === "hidden") return null;
  return (
    <section class="lw" aria-label={w.title}>
      <header class="lw-h">{w.icon ? <Icon name={w.icon} size={13} /> : <Icon name="box" size={13} />}<span>{w.title}</span></header>
      <Body out={out} />
    </section>
  );
}

export function LockWidgets() {
  // The raw data of anything that may not show in full leaves memory as the lock screen comes up.
  useEffect(() => { scrubLockFeed(audienceContext.peek()); }, []);
  const list = Object.values(lockFeed.value);
  if (!list.length) return null;
  return <div class="lw-row" role="group" aria-label="Widgets" data-testid="lock-widgets">{list.map((w) => <Card key={w.key} w={w} />)}</div>;
}
