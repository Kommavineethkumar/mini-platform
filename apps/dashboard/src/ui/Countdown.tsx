// The countdown: one figure, its unit and one muted line (core/countdown.ts). Two tiles draw with it: a day the person picked, and an
// event pinned from Schedule (PinTiles.tsx).
import { Button, EmptyPanel, LinkButton } from "@mini/kit";
import { dayFigure, dayOfTile, type Figure } from "../core/countdown";
import type { Instance } from "../core/types";
import { modal, useStore } from "./ctx";

export function CountFigure({ figure: f, title, label, note, onOpen, onRemove }: { figure: Figure; title: string; label?: string; note?: string; onOpen?: () => void; onRemove?: () => void }) {
  const body = (
    <>
      <span class="cd-fig" data-near={f.near ? "" : undefined} data-word={f.unit ? undefined : ""}><span class="cd-big num">{f.big}</span>{f.unit && <span class="cd-unit"> {f.unit}</span>}</span>
      <span class="cd-line">{f.line}</span>
    </>
  );
  return (
    <div class="wv cd">
      {onOpen ? <button type="button" class="cd-main" aria-label={`${title}: ${f.big}${f.unit ? ` ${f.unit}` : ""}, ${f.line}. ${label ?? "Open"}`} title={label} onClick={onOpen}>{body}</button> : <div class="cd-main" role="group" aria-label={title}>{body}</div>}
      {(note || onRemove) && <div class="cd-foot">{note && <span class="cd-note">{note}</span>}{onRemove && <LinkButton tone="muted" label={`Remove ${title} from the Dashboard`} onClick={onRemove}>Remove</LinkButton>}</div>}
    </div>
  );
}

export function Countdown({ inst, preview }: { inst: Instance; preview?: boolean }) {
  const store = useStore(), now = store.minute.value;
  const day = preview ? inDays(now, 12) : dayOfTile(inst.input);
  const set = () => { modal.value = { t: "settings", instance: inst }; };
  if (!day) return store.fixed.value ? <EmptyPanel size="compact" fill icon={null} title="No day is picked." /> : (
    <div class="wv cd"><p class="cd-line">What are you counting to?</p><div><Button size="sm" haspopup="dialog" onClick={set}>Pick a day…</Button></div></div>
  );
  return <CountFigure figure={dayFigure(day, now)} title={store.titleOf(inst)} />;
}
const inDays = (now: number, n: number): string => { const d = new Date(now); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
