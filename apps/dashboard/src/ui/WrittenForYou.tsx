// Dashboard that writes itself (labs.dashwrite): the "Written for you" row above the grid. Each proposal is a ghost of the widget
// (its own static preview, faded and dashed) with a because line, Why? listing what Mini noticed, and Add / Not now; a widget
// nobody presses is offered for removal the same way. Nothing changes until a press, and the last Add or Remove has an Undo for
// ten minutes. Part of the page, never a modal; in a narrow pane the row is one card wide and scrolls sideways.
import { Button, Icon } from "@mini/kit";
import type { Proposal } from "../core/dashWrite";
import type { DashWriter } from "../dashWriter";
import type { Store } from "../store";
import { CatalogPreview, type CatEntry } from "./Catalog";
import { audience } from "./Redacted";
import { cards } from "./Suggested";

const SIGNAL_ICON: Record<string, string> = { opens: "clock", counted: "clock", room: "grid", schedule: "cal", gravity: "layers" };

function ghostEntry(p: Extract<Proposal, { kind: "add" }>): CatEntry {
  const d = p.decl;
  return { key: `dw:${p.id}`, kind: "app", title: d.title, description: d.description ?? "", appId: d.appId, appName: d.appName, sizes: d.sizes, defaultSize: d.defaultSize, placements: d.placements ?? ["dashboard"], preview: d.preview, decl: d };
}

function Why({ writer, p }: { writer: DashWriter; p: Proposal }) {
  return (
    <div class="dw-why" id={`dw-why-${p.id}`}>
      <p class="dw-why-h">{p.kind === "add" ? "What Mini noticed on this device" : "What the Dashboard counted"}</p>
      <ul>{p.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
      <p class="dw-why-n">Worked out here, from app names, times and counts. Nothing leaves this device.</p>
      <Button size="sm" kind="ghost" onClick={() => writer.forget()}>Forget what it noticed</Button>
    </div>
  );
}

function Ghost({ writer, p }: { writer: DashWriter; p: Proposal }) {
  const open = writer.why.value === p.id;
  const toggle = () => { writer.why.value = open ? null : p.id; };
  const icon = p.kind === "add" ? SIGNAL_ICON[p.signals[0] ?? "opens"] ?? "clock" : "clock";
  const label = p.kind === "add" ? `Suggested: ${p.decl.title} from ${p.decl.appName}` : `Suggested: remove ${p.title}`;
  return (
    <article class={`dw-ghost dw-${p.kind}`} aria-label={label} data-proposal={p.id}>
      <div class="dw-head">
        <div class="dw-head-t">
          <div class="dw-t">{p.kind === "add" ? `Add ${p.decl.title}?` : `Remove ${p.title}?`}</div>
          <div class="dw-s">{p.kind === "add" ? p.decl.appName : "Nobody has pressed it in weeks"}</div>
        </div>
        <span class="dw-from" title="From how you use Mini on this device"><Icon name={icon} size={12} /></span>
      </div>
      {p.kind === "add" && <div class="dw-pv" aria-hidden="true"><CatalogPreview e={ghostEntry(p)} size={p.decl.defaultSize === "s" ? "s" : "m"} width={240} /></div>}
      <p class="dw-because"><span class="dw-bc">Because</span> {p.because}</p>
      {open && <Why writer={writer} p={p} />}
      <div class="dw-actions">
        {p.kind === "add"
          ? <Button size="sm" kind="primary" onClick={() => writer.add(p)}>Add</Button>
          : <Button size="sm" kind="primary" onClick={() => writer.remove(p)}>Remove</Button>}
        <Button size="sm" kind="ghost" onClick={() => writer.notNow(p)}>Not now</Button>
        <Button size="sm" kind="ghost" expanded={open} onClick={toggle}>Why?</Button>
      </div>
    </article>
  );
}

export function WrittenForYou({ store, writer }: { store: Store; writer?: DashWriter }) {
  if (!writer || !writer.on.value) return null;
  const a = audience.value;
  if (a.locked || a.presenting || store.editing.value) return null;
  const shelf = new Set(cards.value.flatMap((c) => (c.kind === "add" && c.widget ? [`${c.app}/${c.widget}`] : [])));
  const list = writer.proposals(shelf);
  const recent = writer.undoable();
  if (!list.length && !recent) return null;
  return (
    <section class="dw-row" aria-label="Written for you" data-testid="dashwrite" data-mini-region="dashwrite" data-mini-region-label="Written for you">
      <div class="dw-top">
        <h2 class="dw-title">Written for you</h2>
        <span class="dw-sub">From how you use Mini on this device. Nothing changes until you press.</span>
      </div>
      {recent && (
        <div class="dw-undo" role="status">
          <Icon name="check" size={13} /> <span>{recent.text}</span>
          <Button size="sm" kind="ghost" onClick={() => writer.undo()}>Undo</Button>
          <span class="dw-sub">for 10 min</span>
        </div>
      )}
      {list.length > 0 && <div class="dw-cards">{list.map((p) => <Ghost key={p.id} writer={writer} p={p} />)}</div>}
    </section>
  );
}
