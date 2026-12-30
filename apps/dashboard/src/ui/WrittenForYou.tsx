// Dashboard that writes itself (labs.dashwrite): the "Written for you" row above the grid. Each proposal is a ghost of the widget
// (its own static preview, faded and dashed) with a because line, Why? listing what Mini noticed, and Add / Not now; a widget
// nobody presses is offered for removal the same way. Nothing changes until a press, and the last Add or Remove has an Undo for
// ten minutes. Part of the page, never a modal; in a narrow pane the row is one card wide and scrolls sideways.
// Toggle what you did this week: under Why? each line a proposal rests on is a switch (role="switch", named by its words). A line
// switched off stops counting; the card is worked out again in place and the row's status line says what changed. A card whose
// lines are all off is set aside, and the row keeps "Count everything again" so it can always come back.
import { Button, Icon, Toggle } from "@mini/kit";
import { useRef } from "preact/hooks";
import type { Proposal, ShownLine } from "../core/dashWrite";
import type { DashWriter } from "../dashWriter";
import type { Store } from "../store";
import { CatalogPreview } from "../later";
import type { CatEntry } from "./Catalog";
import { audience } from "./Redacted";
import { cards } from "./Suggested";

const SIGNAL_ICON: Record<string, string> = { opens: "clock", counted: "clock", room: "grid", schedule: "cal", gravity: "layers" };

function ghostEntry(p: Extract<Proposal, { kind: "add" }>): CatEntry {
  const d = p.decl;
  return { key: `dw:${p.id}`, kind: "app", title: d.title, description: d.description ?? "", appId: d.appId, appName: d.appName, sizes: d.sizes, defaultSize: d.defaultSize, placements: d.placements ?? ["dashboard"], preview: d.preview, decl: d };
}

/** After a switch, if the card it was on is gone (set aside), keep the keyboard in the row: on the status line. */
function keepFocus(p: Proposal) {
  setTimeout(() => {
    if ([...document.querySelectorAll<HTMLElement>("[data-proposal]")].some((e) => e.dataset.proposal === p.id)) return;
    document.getElementById("dw-status")?.focus();
  }, 0);
}

function Lines({ writer, p }: { writer: DashWriter; p: Proposal }) {
  const head = `dw-lh-${p.id}`, note = `dw-ln-${p.id}`;
  const change = (l: ShownLine, on: boolean) => { writer.setLine(p, l.id, on); keepFocus(p); };
  return (
    <>
      <p class="dw-why-h" id={head}>{p.kind === "add" ? "What you did this week" : "Days you had the Dashboard open"}</p>
      <ul class={`dw-lines${p.kind === "remove" ? " dw-days" : ""}`} aria-labelledby={head} aria-describedby={note}>
        {p.lines.map((l) => (
          <li key={l.id} class={`dw-line${l.on ? "" : " off"}`}>
            <Toggle on={l.on} label={l.text} onChange={(v) => change(l, v)} />
            <span aria-hidden="true">{l.text}</span>
          </li>
        ))}
      </ul>
      <p class="dw-why-n" id={note}>
        {p.kind === "add"
          ? "Switch off what shouldn't count. The suggestion is worked out again from the lines left on, and goes away with none."
          : "Switch off a day that shouldn't count. Only the days left on are counted."}
      </p>
      {p.lines.some((l) => !l.on) && <Button size="sm" kind="ghost" onClick={() => writer.countAgain(p)}>Count everything again</Button>}
    </>
  );
}

function Why({ writer, p }: { writer: DashWriter; p: Proposal }) {
  const toggles = p.lines.length > 0;
  return (
    <div class="dw-why" id={`dw-why-${p.id}`}>
      {(p.kind === "remove" || !toggles) && <p class="dw-why-h">{p.kind === "add" ? "What Mini noticed on this device" : "What the Dashboard counted"}</p>}
      {(p.kind === "remove" || !toggles) && <ul>{p.evidence.map((e) => <li key={e}>{e}</li>)}</ul>}
      {toggles && <Lines writer={writer} p={p} />}
      <p class="dw-why-n">Worked out here, from app names, times and counts. Nothing leaves this device.</p>
      <Button size="sm" kind="ghost" onClick={() => writer.forget()}>Forget what it noticed</Button>
    </div>
  );
}

function Ghost({ writer, p }: { writer: DashWriter; p: Proposal }) {
  const open = writer.why.value === p.id;
  // The because line marks itself for a moment when a switch rewrote it (no movement with reduced motion).
  const was = useRef(p.because);
  const changed = was.current !== p.because;
  was.current = p.because;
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
      {/* What it draws is made up, and "8 min to go" at the top of the page would be believed. */}
      {p.kind === "add" && <figure class="dw-fig"><div class="dw-pv" aria-hidden="true"><CatalogPreview e={ghostEntry(p)} size={p.decl.defaultSize === "s" ? "s" : "m"} width={240} /></div><figcaption>An example, not your own</figcaption></figure>}
      <p key={p.because} class={`dw-because${changed ? " dw-changed" : ""}`}><span class="dw-bc">Because</span> {p.because}</p>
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
  if (!writer?.on.value) return null;
  const a = audience.value;
  if (a.locked || a.presenting || store.editing.value) return null;
  const shelf = new Set(cards.value.flatMap((c) => (c.kind === "add" && c.widget ? [`${c.app}/${c.widget}`] : [])));
  const list = writer.proposals(shelf);
  const recent = writer.undoable();
  const aside = writer.setAside(shelf);
  const status = writer.status.value;
  if (!list.length && !recent && !aside && !status) return null;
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
      {aside > 0 && (
        <div class="dw-aside">
          <span>{aside === 1 ? "1 suggestion is set aside" : `${aside} suggestions are set aside`} because of lines you switched off.</span>
          <Button size="sm" kind="ghost" onClick={() => writer.countAgain()}>Count everything again</Button>
        </div>
      )}
      <p id="dw-status" class="dw-status" role="status" tabIndex={-1}>{status ?? ""}</p>
    </section>
  );
}
