// Moldable by talking (Labs, Moldable's own `labsMoldTalk` setting). Under a saved view's preview (a table, a list, a bar chart
// or a tree): say how it should change, read each proposed change before and after, and accept or reject it on its own.
// Nothing is saved until a change is accepted;
// accepted changes are listed with an Undo each (TalkedChanges, shown even with the lab off so an undo is always in reach).
// The rules are local (core/molds.ts): no network, no model, and no change to anything but this one tool.
import { useRef, useState } from "preact/hooks";
import { Button, Field } from "@mini/kit";
import { cleanChanges, groupRuns, groupSize, hunkPreview, nextChangeId, propose, suggestions, understands, type Change, type NotUnderstood, type Still } from "../core/molds";
import type { Session, Tool } from "../core/session";
import type { Tone, ViewSpec } from "../core/views";
import { Cell, GroupHead, RowNote } from "./BasicViews";
import { ChartView } from "./ChartViews";
import { useFocusAfter } from "./hooks";

type Table = Extract<ViewSpec, { kind: "table" }>;
type TableRow = Table["rows"][number];

const toneClass = (tone?: Tone): string | undefined => (tone ? `mo-tone mo-tone-${tone}` : undefined);
const nothing = () => {};

/** A small, still table for a before or after: no sorting, no keyboard stops, nothing to inspect. Groups keep their headers. */
function StillTable({ spec, caption }: { spec: Table; caption: string }) {
  const line = (row: TableRow) => (
    <tr class={toneClass(row.tone)}>
      {row.cells.map((cell, k) => <td>{k === 0 && row.note && <RowNote tone={row.tone} note={row.note} />}<Cell table={spec} column={spec.columns[k] ?? ""} cell={cell} /></td>)}
    </tr>
  );
  const groupBy = spec.groupBy;
  return (
    <div class="mo-scroll">
      <table class="tbl mo-table sf-still">
        <caption>{caption}</caption>
        <thead><tr>{spec.columns.map((c) => <th scope="col">{c}</th>)}</tr></thead>
        {groupBy === undefined ? <tbody>{spec.rows.map(line)}</tbody> : groupRuns(spec.rows).map((run) => (
          <tbody class="mo-group">
            <GroupHead columns={spec.columns.length} groupBy={groupBy} name={run.key} size={groupSize(spec, run.key, run.rows.length)} />
            {run.rows.map(line)}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** A still before or after of a list, a bar chart or a tree's lines, with a caption. Nothing in it can be focused or pressed. */
function StillView({ still, caption }: { still: Still; caption: string }) {
  if (still.kind === "table") return <StillTable spec={still} caption={caption} />;
  return (
    <figure class="sf-still sf-still-fig">
      <figcaption>{caption}</figcaption>
      {still.kind === "bars" ? <ChartView spec={still} onInspect={nothing} />
        : still.kind === "list" ? (
          <ul class="sf-still-lines">
            {still.rows.map((r) => (
              <li class={`mo-row${r.tone ? ` mo-tone mo-tone-${r.tone}` : ""}`}>
                {r.note && <RowNote tone={r.tone} note={r.note} />}<span class="mo-cell">{r.label}</span>{r.detail && <span class="mo-detail">{r.detail}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <ul class="sf-still-lines">
            {still.lines.map((l) => (
              <li class={`mo-row${l.tone ? ` mo-tone mo-tone-${l.tone}` : ""}`} style={`--level:${l.level - 1}`}>
                <span class="mo-cell sf-still-indent">{l.note && <RowNote tone={l.tone} note={l.note} />}{l.label}</span>{l.detail && <span class="mo-detail">{l.detail}</span>}
              </li>
            ))}
          </ul>
        )}
      {(still.kind === "list" ? still.rows.length : still.kind === "bars" ? still.items.length : still.lines.length) === 0 && <p class="sf-muted">Nothing shown.</p>}
    </figure>
  );
}

const PLACEHOLDERS: Partial<Record<ViewSpec["kind"], string>> = {
  table: "Put the due date first and make overdue rows red",
  list: "Sort A to Z and show only the first 10",
  bars: "Sort bars highest first and colour bars over 100 red",
  tree: "Open two levels and hide nodes named test",
};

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
  // Accept and Reject leave with their change: the keyboard goes to the same button of the next one, or back to the field.
  const root = useRef<HTMLElement>(null);
  const focusAfter = useFocusAfter();
  const toNext = (h: Change, name: "Accept" | "Reject") => {
    const i = hunks.indexOf(h), last = hunks.length === 1;
    focusAfter(() => {
      const left = [...(root.current?.querySelectorAll<HTMLElement>(`.sf-hunk button[aria-label^="${name}:"]:not(:disabled)`) ?? [])];
      return left[Math.min(i, left.length - 1)] ?? (last ? root.current?.querySelector<HTMLElement>(".sf-talk-ask input") : null);
    });
  };
  // A change being saved now: a second press on its Accept before the save lands must not add it twice.
  const saving = useRef(new Set<Change>());
  const accept = async (h: Change) => {
    if (saving.current.has(h) || !spec || !hunkPreview(spec, h)) return;
    saving.current.add(h);
    toNext(h, "Accept");
    try {
      const now = latest(session, tool);
      const change = { ...h, id: nextChangeId(now.changes) };
      const changes = cleanChanges([...(now.changes ?? []), change]);
      // A save can succeed while filtering out this change. Keep the proposal available instead.
      if (!changes?.some((c) => c.id === change.id)) {
        setStatus(cleanChanges([change])
          ? "This view is full. Undo a change to make room, then try again."
          : "This change cannot be saved. Try a shorter name or a simpler request.");
        return;
      }
      await session.saveTool({ ...now, changes });
      setHunks((hs) => hs.filter((x) => x !== h));
      setStatus(`Accepted: ${h.says}. Undo it under Changes made by talking.`);
    } catch {
      setStatus(`Could not save: ${h.says}. Nothing changed; it is still listed, so try again.`);
    } finally {
      saving.current.delete(h);
    }
  };
  const reject = (h: Change) => {
    toNext(h, "Reject");
    setHunks((hs) => hs.filter((x) => x !== h));
    setStatus(`Left out: ${h.says}. Nothing changed.`);
  };
  const ideas = spec ? suggestions(spec) : [];

  return (
    <section ref={root} class="sf-talk" aria-label="Change this view by talking">
      <h3 class="sf-sub">Say what to change</h3>
      <form class="sf-talk-ask" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <div class="sf-grow">
          <Field ariaLabel="Say what to change" value={text} onInput={setText} placeholder={PLACEHOLDERS[spec?.kind ?? "table"] ?? PLACEHOLDERS.table}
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
          <p class="sf-muted">I understand: {understands(spec?.kind ?? "table")}</p>
        </div>
      )}
      {spec && hunks.length > 0 && (
        <ol class="sf-hunks" aria-label="Proposed changes">
          {hunks.map((h) => {
            const pv = hunkPreview(spec, h);
            return (
              <li class="sf-hunk">
                <p class="sf-hunk-head"><span class="sf-hunk-part">{h.part}</span> {h.says}</p>
                <p class="sf-muted">{pv?.summary ?? "This change does not fit the current preview."}</p>
                {pv && (
                  <div class="sf-hunk-diff">
                    <StillView still={pv.before} caption="Before" />
                    <StillView still={pv.after} caption="After" />
                  </div>
                )}
                <div class="sf-talk-acts">
                  <Button kind="primary" icon="check" label={`Accept: ${h.says}`} disabled={!pv} onClick={() => void accept(h)}>Accept</Button>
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
  const root = useRef<HTMLElement>(null);
  const focusAfter = useFocusAfter();
  if (!changes.length && !status) return null;
  const undo = async (c: Change) => {
    const now = latest(session, tool), i = changes.indexOf(c);
    focusAfter(() => { const left = [...(root.current?.querySelectorAll<HTMLElement>("button") ?? [])]; return left[Math.min(i, left.length - 1)] ?? root.current; });
    try {
      await session.saveTool({ ...now, changes: (now.changes ?? []).filter((x) => x.id !== c.id) });
      setStatus(`Undone: ${c.says}.`);
    } catch {
      setStatus(`Could not undo: ${c.says}. Nothing changed.`);
    }
  };
  return (
    <section ref={root} class="sf-talked" aria-label="Changes made by talking" tabIndex={-1}>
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
