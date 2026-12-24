// "All your projects' check-ins in one page" (Labs): one card for each project, the ones that need a look first. See across.ts.
import { useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Empty, ErrorNote, Icon, Skeleton, useListMotion } from "@mini/kit";
import { asText, byWords, countWords, firstLines, inOrder, quietWords, standingCounts, standingLabel, standingOf, type Project, type Row, type Standing } from "./across";
import { healthLabel } from "./core";
import type { Across } from "./useAcross";

const MARK: Record<Standing, string> = { off_track: "x", at_risk: "warn", quiet: "clock", on_track: "check" };

/** `onOpen`: goes to that project's own check-ins. */
export function AcrossPage({ across, onOpen }: { across: Across; onOpen(p: Project): void }) {
  const { rows, closed, reading, problem, retry } = across;
  const [only, setOnly] = useState<Standing | null>(null), [said, setSaid] = useState("");
  const now = Date.now(), counts = standingCounts(rows ?? [], now), pick = counts.some(c => c.standing === only) ? only : null;
  const shown = inOrder(rows ?? [], now).filter(r => !pick || standingOf(r, now) === pick);
  const several = new Set(rows?.map(r => r.project.workspace)).size > 1;
  const cards = useRef<HTMLUListElement>(null);
  useListMotion(cards, shown.map(r => r.project.id), { view: pick ?? "" });
  const left = rows?.filter(r => r.update === undefined && !r.problem).length ?? 0;
  const copy = () => { void navigator.clipboard.writeText(asText(shown, Date.now(), several)).then(() => setSaid("Copied as text."), () => setSaid("Could not copy the page.")); };
  if (problem && !rows) return <section class="stack"><ErrorNote error={problem} /><Button class="across-again" onClick={() => retry()}>Try again</Button></section>;
  if (!rows) return <section class="stack"><p class="muted" role="status">Reading your projects…</p></section>;
  if (!rows.length) return <Empty icon="folder" title="No projects yet" sub="The projects you are in show up here, each with its latest check-in." />;
  return <section class="stack across" aria-labelledby="across-title">
    <div class="across-head">
      <div><h2 id="across-title">Where things stand</h2>
        <p class="muted" role="status">{left && reading ? `Reading ${rows.length - left} of ${rows.length} projects…` : countWords(rows, now)}</p></div>
      <div class="across-act"><span class="muted lab-small" role="status">{said}</span><Button size="sm" disabled={left > 0} onClick={copy}>Copy as text</Button></div>
    </div>
    {problem && <ErrorNote error={problem} />}
    {counts.length > 1 && <ChipGroup label="Show projects by health">
      <Chip pressed={!pick} onClick={() => setOnly(null)}>All</Chip>
      {counts.map(c => <Chip key={c.standing} pressed={pick === c.standing} count={c.count} onClick={() => { setSaid(""); setOnly(pick === c.standing ? null : c.standing); }}>{standingLabel(c.standing)}</Chip>)}
    </ChipGroup>}
    <ul ref={cards} class="across-list">{shown.map(row => <li key={row.project.id} data-flip-key={row.project.id}>
      <Card row={row} now={now} several={several} onOpen={() => onOpen(row.project)} onRetry={() => retry(row.project.id)} /></li>)}</ul>
    {closed > 0 && <p class="muted lab-small">{closed === 1 ? "1 finished or archived project is" : `${closed} finished or archived projects are`} left out.</p>}
  </section>;
}

function Card({ row, now, several, onOpen, onRetry }: { row: Row; now: number; several: boolean; onOpen(): void; onRetry(): void }) {
  const { project, update: u, problem } = row, standing = standingOf(row, now), quiet = u === undefined ? "" : quietWords(u, now);
  return <article class="across-card" data-standing={standing ?? undefined}>
    <div class="across-top">
      <h3><button type="button" class="across-open" title={`Open the check-ins of ${project.name}`} onClick={onOpen}>{project.name}</button>
        {several && project.workspaceName && <span class="muted across-ws">{project.workspaceName}</span>}</h3>
      {standing && <span class="across-health"><Icon name={MARK[standing]} size={14} />{u ? healthLabel(u.health) : "Quiet"}</span>}
    </div>
    {problem ? <div class="across-problem"><p class="muted">Its check-ins could not be read. {problem}</p><Button size="sm" kind="ghost" onClick={onRetry}>Try again</Button></div>
      : u === undefined ? <Skeleton width="60%" />
      : <>
        <p class="muted across-by">{quiet && <strong>{quiet}</strong>}{u && <span>{byWords(u, now)}</span>}</p>
        {u && <dl class="across-lines">{firstLines(u).map(l => <div key={l.label} data-part={l.label}><dt>{l.label}</dt><dd>{l.text}{l.more > 0 && <span class="muted"> and {l.more} more</span>}</dd></div>)}</dl>}
      </>}
  </article>;
}
