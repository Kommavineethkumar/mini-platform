// Moldable by talking (Labs, Moldable's own `labsMoldTalk` setting). Under a saved view's preview: say how it should change,
// read each proposed change before and after, and accept or reject it on its own. Nothing is saved until a change is accepted;
// accepted changes are listed with an Undo each (TalkedChanges, shown even with the lab off so an undo is always in reach).
// The rules are local (core/molds.ts): no network, no model, and no change to anything but this one tool.
import { useRef, useState } from "preact/hooks";
import { Button, Field } from "@mini/kit";
import { hunkPreview, nextChangeId, propose, suggestions, type Change, type NotUnderstood } from "../core/molds";
import type { Session, Tool } from "../core/session";
import type { ViewSpec } from "../core/views";
import { RowNote } from "./BasicViews";

type Table = Extract<ViewSpec, { kind: "table" }>;

/** A small, still table for a before or after: no sorting, no keyboard stops, nothing to inspect. */
function StillTable({ spec, caption }: { spec: Table; caption: string }) {
  return (
    <div class="mo-scroll">
      <table class="tbl mo-table sf-still">
        <caption>{caption}</caption>
        <thead><tr>{spec.columns.map((c) => <th scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {spec.rows.map((row) => (
            <tr class={row.tone ? `mo-tone mo-tone-${row.tone}` : undefined}>
              {row.cells.map((cell, k) => <td>{k === 0 && row.note && <RowNote tone={row.tone} note={row.note} />}{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many.replace("{n}", String(n)));

/** The latest saved copy of a tool: a change accepted a moment ago may not have reached the props yet. */
const latest = (session: Session, tool: Tool): Tool => session.listTools().find((t) => t.id === tool.id) ?? tool;

export function MoldTalk({ tool, session, spec }: { tool: Tool; session: Session; spec: ViewSpec | undefined }) {
  const [text, setText] = useState("");
  const [hunks, setHunks] = useState<Change[]>([]);
  const [missed, setMissed] = useState<NotUnderstood[]>([]);
  const [reason, setReason] = useState<string>();
  const [status, setStatus] = useState("");

  const ask = (request: string) => {
    if (!spec || !request.trim()) return;
    const p = propose(request, spec);
    setHunks(p.hunks);
    setMissed(p.notUnderstood);
    setReason(p.reason);
    setStatus(p.reason ?? (p.hunks.length
      ? `${plural(p.hunks.length, "1 change", "{n} changes")} to look at. Nothing has changed yet.`
      : "No change to propose."));
  };
  // A change being saved now: a second press on its Accept before the save lands must not add it twice.
  const saving = useRef(new Set<Change>());
  const accept = async (h: Change) => {
    if (saving.current.has(h)) return;
    saving.current.add(h);
    try {
      const now = latest(session, tool);
      await session.saveTool({ ...now, changes: [...(now.changes ?? []), { ...h, id: nextChangeId(now.changes) }] });
      setHunks((hs) => hs.filter((x) => x !== h));
      setStatus(`Accepted: ${h.says}. Undo it under Changes made by talking.`);
    } catch {
      setStatus(`Could not save: ${h.says}. Nothing changed; it is still listed, so try again.`);
    } finally {
      saving.current.delete(h);
    }
  };
  const reject = (h: Change) => {
    setHunks((hs) => hs.filter((x) => x !== h));
    setStatus(`Left out: ${h.says}. Nothing changed.`);
  };
  const ideas = spec ? suggestions(spec) : [];

  return (
    <section class="sf-talk" aria-label="Change this view by talking">
      <h3 class="sf-sub">Say what to change</h3>
      <form class="sf-talk-ask" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <div class="sf-grow">
          <Field ariaLabel="Say what to change" value={text} onInput={setText} placeholder="Put the due date first and make overdue rows red"
            hint="Each part is proposed on its own, and nothing changes until you accept it." />
        </div>
        <Button type="submit" icon="wand" disabled={!spec || !text.trim()}>Propose</Button>
      </form>
      {ideas.length > 0 && (
        <fieldset class="sf-talk-ideas" aria-label="Suggestions">
          {ideas.map((s) => <Button size="sm" onClick={() => { setText(s); ask(s); }}>{s}</Button>)}
        </fieldset>
      )}
      <output class="sf-muted sf-talk-status">{status}</output>
      {reason && <p class="sf-muted">{reason}</p>}
      {missed.length > 0 && (
        <div class="sf-talk-missed">
          <p>{plural(missed.length, "I could not turn this part into a change:", "I could not turn these parts into changes:")}</p>
          <ul>{missed.map((m) => <li><q>{m.text}</q>: {m.why}.</li>)}</ul>
          <p class="sf-muted">I understand: put or move a column first or last, rename or hide a column, sort or group by a column, hide rows or show only rows (by a value, "overdue", "older than 7 days", "over 100"), mark rows red, orange or green, and show only the first few rows.</p>
        </div>
      )}
      {spec && hunks.length > 0 && (
        <ol class="sf-hunks" aria-label="Proposed changes">
          {hunks.map((h) => {
            const pv = hunkPreview(spec, h);
            return (
              <li class="sf-hunk">
                <p class="sf-hunk-head"><span class="sf-hunk-part">{h.part}</span> {h.says}</p>
                {pv && <p class="sf-muted">{pv.summary}</p>}
                {pv && (
                  <div class="sf-hunk-diff">
                    <StillTable spec={pv.before} caption="Before" />
                    <StillTable spec={pv.after} caption="After" />
                  </div>
                )}
                <div class="sf-talk-acts">
                  <Button kind="primary" icon="check" label={`Accept: ${h.says}`} onClick={() => void accept(h)}>Accept</Button>
                  <Button icon="x" label={`Reject: ${h.says}`} onClick={() => reject(h)}>Reject</Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** The changes a tool keeps from talking, newest last, each with its own Undo. */
export function TalkedChanges({ tool, session }: { tool: Tool; session: Session }) {
  const [status, setStatus] = useState("");
  const changes = tool.changes ?? [];
  if (!changes.length && !status) return null;
  const undo = async (c: Change) => {
    const now = latest(session, tool);
    try {
      await session.saveTool({ ...now, changes: (now.changes ?? []).filter((x) => x.id !== c.id) });
      setStatus(`Undone: ${c.says}.`);
    } catch {
      setStatus(`Could not undo: ${c.says}. Nothing changed.`);
    }
  };
  return (
    <section class="sf-talked" aria-label="Changes made by talking">
      <h3 class="sf-sub">Changes made by talking</h3>
      {changes.length > 0 && (
        <ul>
          {changes.map((c) => (
            <li class="sf-talked-row">
              <span><span class="sf-hunk-part">{c.part}</span> {c.says}</span>
              <Button size="sm" icon="history" label={`Undo: ${c.says}`} onClick={() => void undo(c)}>Undo</Button>
            </li>
          ))}
        </ul>
      )}
      <output class="sf-muted sf-talk-status">{status}</output>
    </section>
  );
}
