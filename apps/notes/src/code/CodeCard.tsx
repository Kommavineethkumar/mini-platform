// A piece of code kept in a note, in the preview: a card with the part's name and where it is, the code, and on the right one
// quiet word on how the file reads now (looks.ts). When the code has changed, that word unfolds what changed, line by line, in
// the code's own place, with the choice to take the file's version or to keep the note's.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { codePlace, type CodeSource } from "@mini/sdk";
import { Button, Icon, motionLevel, useListMotion, type IconName } from "@mini/kit";
import { blockKey, type CodeBlock, type NewCode } from "./block";
import type { Looks } from "./looks";
import { codeRows, type CodeRow } from "./rows";
import "./code.css";

/** What the cards of a note need of it. The same object until what can be done with them changes. */
export interface CodeCards {
  looks: Looks;
  /** Go to the lines, or to the file alone where they are no longer in it. */
  open(source: CodeSource, linesGone: boolean): void;
  /** Put the file's version in the note: the piece as it reads there then, or null when it was not done. Absent where the note can't be changed. */
  take?(block: CodeBlock, now: NewCode): string | null;
}

/** How long the changed lines take to settle, and a little more, before the code is drawn as one text again. */
const SETTLED_MS = 450;

const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;
const iconOf = (path: string): IconName => (/\.(mdx?|markdown|txt|rst|adoc|csv|tsv|log)$/i.test(path) ? "doc" : "code");

export function CodeCard({ block, cards }: { block: CodeBlock; cards: CodeCards }) {
  const key = blockKey(block), { source } = block, { looks } = cards;
  const [, heard] = useState(0);
  // Before the first paint, so an answer that comes at once is not missed.
  useLayoutEffect(() => looks.hear(() => heard((n) => n + 1)), [looks]);
  const look = looks.of(key), changed = look?.state === "changed" ? look : null;
  /** The piece whose changes are unfolded, and the one that has just taken them. */
  const [open, setOpen] = useState<string | null>(null), [taken, setTaken] = useState<{ key: string; rows: CodeRow[] } | null>(null);
  const card = useRef<HTMLElement>(null), state = useRef<HTMLButtonElement>(null), id = useId();
  const rows = useMemo(() => (changed && open === key ? codeRows(block.code, changed.text) : null), [changed, open, key]);
  const settling = taken?.key === key ? taken.rows : null;

  useEffect(() => {
    if (!settling) return;
    const t = setTimeout(() => setTaken(null), SETTLED_MS);
    return () => clearTimeout(t);
  }, [settling]);
  // The button that was pressed is gone with the changes: the keyboard stays on the card.
  useLayoutEffect(() => { if (settling && !card.current?.contains(document.activeElement)) card.current?.querySelector<HTMLElement>(".code-open")?.focus({ preventScroll: true }); }, [settling]);

  const at = look && "line" in look ? { ...source, line: look.line, to: look.to } : source, name = source.title || fileOf(source.path);
  const take = () => {
    const became = changed && rows && cards.take?.(block, changed);
    if (!became) return;
    setTaken({ key: became, rows });
    setOpen(null);
  };
  const fold = () => { setOpen(null); state.current?.focus({ preventScroll: true }); };
  return (
    <figure ref={card} class="code-card" data-block-line={block.from} aria-label={`Code: ${source.title ? `${source.title}, ` : ""}${codePlace(at)}`}>
      <figcaption class="code-head">
        <span class="code-what">
          <Icon name={iconOf(source.path)} size={13} />
          <span class="code-name">{name}</span>
          <span class="code-where" title={at.line === source.line && at.to === source.to ? undefined : `${codePlace(source)} when it was kept`}>{codePlace(at)}</span>
        </span>
        <span class="code-side">
          {(look?.state === "same" || look?.state === "moved") && <span class="code-state"><Icon name="check" size={12} />Up to date</span>}
          {look?.state === "gone" && <span class="code-state"><Icon name="info" size={12} />No longer in the file</span>}
          {look?.state === "nofile" && <span class="code-state" title="There is no such file in your workspace folder"><Icon name="info" size={12} />The file is gone</span>}
          {changed && <button ref={state} type="button" class="code-state code-changed" aria-expanded={!!rows} aria-controls={rows ? id : undefined} onClick={() => setOpen(rows ? null : key)}><Icon name="edit" size={12} />Changed since you kept it<Icon name={rows ? "up" : "down"} size={12} /></button>}
          {look?.state !== "nofile" && <Button size="sm" class="code-open" icon="popout" onClick={() => cards.open(at, look?.state === "gone")}>Open in Editor</Button>}
        </span>
      </figcaption>
      {rows || settling
        ? <Lines id={id} rows={rows ?? settling ?? []} left={!rows} />
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a block of code that scrolls sideways must take the keyboard to be scrolled by it
        // biome-ignore lint/a11y/useAriaPropsSupportedByRole: what takes the keyboard says what it is, as every block of code in a note
        : <pre class="md-code" data-lang={block.lang || undefined} tabIndex={0} aria-label={block.lang ? `Code, ${block.lang}` : "Code"}><code>{block.code}</code></pre>}
      {rows && changed && (
        <div class="code-acts">
          {!cards.take ? <span class="muted">This note can't be changed here now, so it stays as it is.</span>
            : changed.cut ? <span class="muted">It is over {changed.text.split("\n").length} lines now, too long to take here. Open it in the Editor and keep what you need.</span>
            : <Button size="sm" kind="primary" onClick={take}>Take the new version</Button>}
          <Button size="sm" kind="ghost" onClick={fold}>{cards.take ? "Keep mine" : "Close"}</Button>
        </div>
      )}
    </figure>
  );
}

const SAYS = { old: { sign: "−", word: "In the note" }, new: { sign: "+", word: "In the file now" } } as const;

/** The note's lines and the file's in one. `left`: the note took the file's, so its own old ones go and the others close up. */
function Lines({ id, rows, left }: { id: string; rows: readonly CodeRow[]; left: boolean }) {
  const root = useRef<HTMLElement>(null);
  const shown = rows.map((r, i) => ({ ...r, key: String(i) })).filter((r) => !left || r.kind !== "old");
  useListMotion(root, shown.map((r) => r.key), { still: motionLevel() !== "full" });
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls sideways, as the block of code it stands for
    <section ref={root} id={id} class={`md-code code-lines${left ? " settled" : ""}`} aria-label={left ? "Code" : "What changed"} tabIndex={0}>
      {shown.map((r) => (
        <div key={r.key} data-flip-key={r.key} class={`code-line ${r.kind}`}>
          <span class="code-sign">{!left && r.kind !== "same" && <span role="img" aria-label={SAYS[r.kind].word}>{SAYS[r.kind].sign}</span>}</span>
          <code>{r.text || " "}</code>
        </div>
      ))}
    </section>
  );
}
