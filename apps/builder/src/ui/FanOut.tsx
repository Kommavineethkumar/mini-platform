// Fan out (Labs, Builder setting `labsFanOut`, off by default). One thing per line, one app draft per line, side by side like the
// panes of a workspace: each tile runs in Builder's own sandboxed preview, can take the whole stage (Expand) and give it back
// (Balance), be starred, or have its words changed and be made again on its own. Builder's note floats over the tiles: it says
// what it made, what it could not, and asks one question with its answers as buttons (keep them all, keep the starred ones, make
// one app of them, not now). Nothing is kept or changed in the project until one of those is pressed. Builder makes every draft
// itself (core/fanOut.ts), without a model.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useKeepFocus } from "./keepFocus";
import { Icon } from "@mini/kit";
import { MAX_LINES, fanOut, foldOf, keptDrafts, keptNote, linesOf, noteFor, textOf, tileOf, type Answer, type Line, type Source, type Tile } from "../core/fanOut";
import type { Draft } from "../core/types";

/** A hand-off another app made: the lines it sent and where they came from. */
export interface FanOutStart { lines: Line[]; more: number; from: Source | null }

const SAMPLE = "Track the books I lend to friends\nA countdown to the team offsite\nLog my runs and show the week";

type Kept = Draft & { projectId: string };
/** After keeping: the kept drafts, and which tile each came from, so a kept tile opens as its project. */
type After = { kind: "kept"; drafts: Kept[]; byKey: ReadonlyMap<string, Kept> } | { kind: "none" };

export function FanOut({ draft, onApply, onKeep, onUsed, onClose, preview, start, newId }: {
  draft: Draft;
  /** Open a draft in Builder. Resolves false when the project changed under it. */
  onApply: (next: Draft, base: Draft) => Promise<boolean>;
  /** Keep these drafts as projects. Resolves false when they could not all be kept. */
  onKeep: (drafts: (Draft & { projectId: string })[]) => Promise<boolean>;
  /** A draft became the one on screen: say so where Builder says such things. */
  onUsed: (said: string) => void;
  onClose: () => void;
  /** Builder's live preview for a draft. */
  preview?: (d: Draft) => ComponentChildren;
  /** Lines another app sent. They fill the box and are made at once: the person sent them to be made. */
  start?: FanOutStart | null;
  /** A new project id. */
  newId: () => string;
}) {
  const [text, setText] = useState(() => (start ? textOf(start.lines) : ""));
  const [from, setFrom] = useState<Source | null>(start?.from ?? null);
  const [sentLines, setSentLines] = useState<Line[] | null>(start?.lines ?? null);
  const [tiles, setTiles] = useState<Tile[] | null>(() => (start ? fanOut(start.lines, draft) : null));
  const [more, setMore] = useState(start?.more ?? 0);
  const [starred, setStarred] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [after, setAfter] = useState<After>({ kind: "none" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [tucked, setTucked] = useState(false);
  const [side, setSide] = useState<"right" | "left">("right");
  const [nudge, setNudge] = useState({ x: 0, y: 0 });
  const box = useRef<HTMLTextAreaElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const root = useRef<HTMLElement>(null);
  const note = useRef<HTMLElement>(null);
  useEffect(() => { if (!start) box.current?.focus(); }, []);

  // The lines a tile was made from: what the box said, or what another app sent with its authors, while the box still says it.
  const linesNow = (): { lines: Line[]; more: number } => {
    const typed = linesOf(text);
    if (sentLines && textOf(sentLines) === textOf(typed.lines)) return { lines: sentLines, more };
    return typed;
  };
  const make = () => {
    const { lines, more: left } = linesNow();
    if (!lines.length) return;
    if (!sentLines || textOf(sentLines) !== textOf(lines)) { setSentLines(null); setFrom(null); }
    setFailed("");
    setMore(left);
    setTiles(fanOut(lines, draft));
    setStarred(new Set());
    setExpanded(null);
    setEditing(null);
    setAfter({ kind: "none" });
    setTucked(false);
  };
  const remake = (t: Tile, words: string) => {
    const said = words.replace(/\s+/g, " ").trim();
    setEditing(null);
    if (!tiles || !said || said === t.line.text) return;
    const i = tiles.indexOf(t);
    const next = tileOf({ text: said, ...(t.line.by ? { by: t.line.by } : {}) }, i, draft);
    setTiles(tiles.map((x) => (x === t ? next : x)));
    setText(textOf(tiles.map((x) => (x === t ? next.line : x.line))));
    if (sentLines) setSentLines(tiles.map((x) => (x === t ? next.line : x.line)));
    setStarred((s) => { if (!s.has(t.key)) return s; const n = new Set(s); n.delete(t.key); n.add(next.key); return n; });
    if (expanded === t.key) setExpanded(next.key);
  };
  const star = (t: Tile) => setStarred((s) => { const n = new Set(s); if (n.has(t.key)) n.delete(t.key); else n.add(t.key); return n; });

  const open = async (d: Draft, said: string) => {
    if (busy) return;
    setBusy(true);
    const ok = await onApply(d, draft);
    setBusy(false);
    if (ok) onUsed(said);
    else setFailed("The project changed while you were choosing, so nothing was replaced. Choose again.");
  };
  const answer = async (id: Answer) => {
    if (!tiles || busy) return;
    if (id === "not-now") { onClose(); return; }
    if (id === "fold") {
      const one = foldOf(tiles.map((t) => t.line), draft);
      await open(one, `${one.name} is your draft now, made from all ${tiles.length} lines at once. Change anything here, or describe a change in Draft with Agent above.`);
      return;
    }
    const chosen = id === "keep-all" ? tiles : tiles.filter((t) => starred.has(t.key));
    if (!chosen.length) return;
    const drafts = keptDrafts(chosen, chosen.map(() => newId()));
    setBusy(true);
    setFailed("");
    const ok = await onKeep(drafts);
    setBusy(false);
    if (ok) { setAfter({ kind: "kept", drafts, byKey: new Map(chosen.flatMap((t, i) => { const d = drafts[i]; return d ? [[t.key, d] as const] : []; })) }); setTucked(false); }
    else setFailed("Not every project could be kept. Builder keeps them for this session; try again when storage is back.");
  };

  // Arrow keys move between tiles, as between panes; Escape gives the stage back to all tiles, then leaves.
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (e.key === "Escape") {
      if (editing) return;
      if (expanded) { e.preventDefault(); setExpanded(null); return; }
      onClose();
      return;
    }
    if (!t?.classList.contains("fo-head") || !grid.current) return;
    const heads = [...grid.current.querySelectorAll<HTMLButtonElement>(".fo-head")];
    const i = heads.indexOf(t as HTMLButtonElement);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (i < 0 || !step) return;
    e.preventDefault();
    heads[(i + step + heads.length) % heads.length]?.focus();
  };

  // A tile whose words were changed keeps the keyboard, and so does the note when it is tucked away or brought back.
  useKeepFocus(root, ({ row, at }) => {
    const tile = row ?? grid.current?.querySelectorAll<HTMLElement>(".fo-tile")[at];
    return tile?.querySelector<HTMLElement>('[aria-label^="Change the words"]') ?? note.current?.querySelector<HTMLElement>('.fo-tab, [aria-label="Tuck the note away"]');
  }, { rows: ".fo-tile", only: ".fo-edit, .fo-note" });

  // The note can be dragged by its title, and stays inside the Fan out area.
  const drag = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("button") || e.button !== 0) return;
    const el = note.current;
    const area = root.current?.getBoundingClientRect();
    if (!el || !area) return;
    const start0 = { x: e.clientX, y: e.clientY, nx: nudge.x, ny: nudge.y };
    const box0 = el.getBoundingClientRect();
    const head = e.currentTarget as HTMLElement;
    head.setPointerCapture?.(e.pointerId);
    const move = (m: PointerEvent) => {
      const dx = Math.min(Math.max(m.clientX - start0.x, area.left - box0.left), area.right - box0.right);
      const dy = Math.min(Math.max(m.clientY - start0.y, area.top - box0.top), area.bottom - box0.bottom);
      setNudge({ x: start0.nx + dx, y: start0.ny + dy });
    };
    const up = () => { head.removeEventListener("pointermove", move); head.removeEventListener("pointerup", up); head.removeEventListener("pointercancel", up); };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
    head.addEventListener("pointercancel", up);
  };

  const said = useMemo(() => noteFor(tiles ?? [], starred, from), [tiles, starred, from]);
  const count = linesOf(text).lines.length;
  const typedMore = linesOf(text).more;

  return (
    <section ref={root} class="fo" aria-label="Fan out" onKeyDown={onKey}>
      <div class="ph">
        <h2 class="cap-t">Fan out</h2>
        <span class="grow" />
        <button type="button" class="btn sm" onClick={onClose}>Use the form instead</button>
      </div>
      <form class="stack" onSubmit={(e) => { e.preventDefault(); make(); }}>
        <label class="lbl" for="fo-in">One thing per line, and Builder makes an app for each</label>
        <textarea id="fo-in" ref={box} class="inp sa-in fo-in" rows={4} value={text} placeholder={SAMPLE}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); make(); } }} />
        <div class="row-gap">
          <button type="submit" class="btn primary" disabled={count === 0}>{count > 1 ? `Make ${count} apps` : "Make the app"}</button>
          {!text.trim() && <button type="button" class="btn" onClick={() => setText(SAMPLE)}>Try an example</button>}
          {typedMore > 0 && <span class="muted small">{`The first ${MAX_LINES} lines are made; ${typedMore} more wait for another round.`}</span>}
        </div>
        <p class="muted small">Builder makes each one itself from its blueprints, without a model. Nothing changes in your project until you choose in the note.</p>
      </form>

      <p class="sr" role="status" aria-live="polite">{tiles ? `${tiles.length} apps, one for each line` : ""}</p>
      {failed && <p class="muted small" role="alert">{failed}</p>}
      {more > 0 && tiles && <p class="muted small">{`${more} more ${more === 1 ? "line was" : "lines were"} left for another round: Builder makes ${MAX_LINES} at a time.`}</p>}

      {tiles && tiles.length > 0 && (
        <ul ref={grid} class="fo-grid" aria-label="Apps, one for each line" data-expanded={expanded ? "true" : undefined}>
          {tiles.map((t) => {
            const big = expanded === t.key;
            const kept = after.kind === "kept" ? after.byKey.get(t.key) : undefined;
            return (
              <li key={t.key} class="fo-tile" data-big={big ? "true" : undefined} data-small={expanded && !big ? "true" : undefined} data-starred={starred.has(t.key) ? "true" : undefined}>
                <div class="fo-top">
                  <button type="button" class="fo-head" aria-expanded={big} title={big ? "Give all apps the same room (Escape)" : "Give this app the stage"}
                    onClick={() => setExpanded(big ? null : t.key)}>
                    <b class="ell">{t.draft.name}</b>
                    <span class="muted small ell">{t.blueprint}</span>
                  </button>
                  {kept && <span class="fo-kept small">Kept</span>}
                  <button type="button" class="fo-icon" aria-pressed={starred.has(t.key)} aria-label={`Star ${t.draft.name}`} title="Star" onClick={() => star(t)}>
                    <Icon name="star" size={14} />
                  </button>
                </div>
                {editing === t.key ? (
                  <form class="fo-edit" onSubmit={(e) => { e.preventDefault(); remake(t, (e.currentTarget.elements.namedItem("words") as HTMLInputElement).value); }}>
                    <input class="inp" name="words" aria-label={`Words for ${t.draft.name}`} defaultValue={t.line.text} maxLength={600} ref={(el) => el?.focus()}
                      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(null); } }} />
                    <button type="submit" class="btn sm">Make again</button>
                  </form>
                ) : (
                  <p class="fo-line">
                    <q>{t.line.text}</q>
                    {t.line.by && <span class="muted small">{` · ${t.line.by}'s card`}</span>}
                  </p>
                )}
                {!expanded || big ? (
                  <div class="rp-stage fo-stage">{preview ? preview(t.draft) : <p class="muted pad" role="status">Loading preview…</p>}</div>
                ) : null}
                <p class="muted small fo-made">{t.made.length ? `Made ${t.made.join(", ").toLowerCase()}` : "Made from the blueprint as it is"}</p>
                {t.notMade.length > 0 && (
                  <ul class="fo-gaps" aria-label={`What ${t.draft.name} could not make`}>
                    {t.notMade.slice(0, 2).map((g) => <li key={g.words} class="small"><q>{g.words}</q>: {g.reason}</li>)}
                  </ul>
                )}
                <div class="row-gap">
                  <button type="button" class="btn primary sm" disabled={busy} onClick={() => void open(kept ?? t.draft, `${(kept ?? t.draft).name} is your draft now. Change anything here, or describe a change in Draft with Agent above.`)}
                    aria-label={`Open ${t.draft.name}`}>Open</button>
                  {editing !== t.key && <button type="button" class="btn sm" onClick={() => setEditing(t.key)} aria-label={`Change the words for ${t.draft.name}`}>Change words</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section ref={note} class="fo-note" aria-label="Builder's note" data-side={side} data-tucked={tucked ? "true" : undefined}
        style={nudge.x || nudge.y ? `transform:translate(${nudge.x}px,${nudge.y}px)` : undefined}>
        {tucked ? (
          <button type="button" class="fo-tab" onClick={() => setTucked(false)} aria-label="Show Builder's note">
            <Icon name="puzzle" size={14} />
            <span>Builder</span>
            {tiles && after.kind === "none" && <span class="fo-dot" aria-hidden="true" />}
          </button>
        ) : (
          <>
            <div class="fo-note-h" onPointerDown={drag}>
              <Icon name="puzzle" size={14} />
              <b>Builder</b>
              <span class="grow" />
              <button type="button" class="fo-icon" aria-label={side === "right" ? "Move the note to the left" : "Move the note to the right"} title="Move to the other side"
                onClick={() => { setSide(side === "right" ? "left" : "right"); setNudge({ x: 0, y: 0 }); }}>
                <Icon name="columns" size={14} />
              </button>
              <button type="button" class="fo-icon" aria-label="Tuck the note away" title="Tuck away" onClick={() => setTucked(true)}>
                <Icon name="minus" size={14} />
              </button>
            </div>
            <div class="fo-say" aria-live="polite">
              {after.kind === "kept" ? (
                <>
                  <p class="fo-bubble">{keptNote(after.drafts)}</p>
                  <div class="fo-answers">
                    {after.drafts.slice(0, 3).map((d) => (
                      <button key={d.projectId} type="button" class="fo-chip" disabled={busy}
                        onClick={() => void open(d, `${d.name} is open. The other projects you kept are in the Project list on the Visual page.`)}>{`Open ${d.name}`}</button>
                    ))}
                    <button type="button" class="fo-chip" onClick={onClose}>Done</button>
                  </div>
                </>
              ) : (
                <>
                  <p class="fo-bubble">{said.said}</p>
                  {said.ask && <p class="fo-ask">{said.ask}</p>}
                  {said.answers.length > 0 && (
                    <div class="fo-answers">
                      {said.answers.map((a) => (
                        <button key={a.id} type="button" class="fo-chip" disabled={busy} onClick={() => void answer(a.id)}>{a.label}</button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </section>
    </section>
  );
}
