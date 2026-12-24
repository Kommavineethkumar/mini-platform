/** biome-ignore-all lint/a11y/noNoninteractiveElementToInteractiveRole: a real table, whose cells the arrow keys go between: the ARIA grid pattern on it */
/** biome-ignore-all lint/a11y/noInteractiveElementToNoninteractiveRole: see above */
// How the workspace's projects are set up, side by side (./setup, ./useSetup): a row a setup file, a column a project, and in each cell a
// word and a mark. A difference opens in the Editor's Diff view; a file that is missing can be copied there, alone or with the others that
// are, after they were listed. Nothing that is there is changed from here.
import { Button, Checkbox, type DeskProject, Dialog, Empty, Icon, MenuItem, Popover, ProjectSwatch, Segmented, Spinner, useRovingGrid } from "@mini/kit";
import { Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Cell, CELL_WORDS, copySource, countWords, fewLines, hasIt, lackedFrom, lacksWords, lineWords, OWN_FILE, SKIPPED_WORDS, whoWords } from "./setup";
import { swapColumn } from "./setupNames";
import { useSetupFiles } from "./setupFiles";
import type { Setup, SetupProject } from "./useSetup";
import "./setup.css";

const MARKS: Partial<Record<Cell["kind"], string>> = { differs: "≠", written: "≈", missing: "−", only: "+" };
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const Name = ({ p, here }: { p: DeskProject; here: boolean }) => <span class="setup-n"><ProjectSwatch color={p.color || "var(--muted)"} /><span>{capital(whoWords(p, here))}</span></span>;
const Mark = ({ kind }: { kind: Cell["kind"] }) => <span class="setup-m" aria-hidden="true">{kind === "same" || kind === "has" ? <Icon name="check" size={11} /> : MARKS[kind]}</span>;

/** The step before several files are copied: from which project, and the ones left out. */
interface Several { from: string; off: ReadonlySet<string> }

export function SetupGrid({ setup }: { setup: Setup }) {
  const { columns, all, here, pick, setPick, close } = setup, files = useSetupFiles(setup), { base, lists, rows, cells, busy } = files;
  const [several, setSeveral] = useState<Several | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** The panel's body; its buttons at the end are beside it. */
  const root = useRef<HTMLDivElement>(null);
  const grid = useRovingGrid<HTMLTableSectionElement>(rows.length * (columns.length + 1), { columns: columns.length + 1 });
  const who = (c: SetupProject | undefined) => (c ? whoWords(c.project, c.project.id === here) : "");
  const compared = columns[base], rest = all.filter((p) => !columns.includes(p));

  // The project that several files are copied to: the one the person is in, else the one compared with.
  const mine = columns.findIndex((c) => c.project.id === here), to = mine < 0 ? base : mine, target = columns[to];
  const sources = columns.map((c, i) => ({ c, lacks: lackedFrom(lists, rows, to, i) })).filter((s) => s.lacks.length);
  const source = sources.find((s) => s.c.project.id === (several ? several.from : compared?.project.id)) ?? sources[0], lacks = source?.lacks ?? [];
  const chosen = several ? lacks.filter((rel) => !several.off.has(rel)) : [];

  /** Where the keyboard goes once what was pressed is drawn no more. */
  const landing = useRef<string | null>(".setup-t tbody [tabindex='0']");
  useLayoutEffect(() => {
    if (!landing.current || busy || !files.ready) return;
    const el = root.current?.closest(".setup")?.querySelector<HTMLElement>(landing.current);
    landing.current = null;
    if (el) (el.matches("td") ? el.querySelector<HTMLElement>("[data-grid-focus]") ?? el : el).focus();
  });
  const cellAt = (r: number, c: number) => `[data-cell="${r}:${c}"]`;
  const step = (s: Several | null) => { landing.current = s ? ".setup-list input" : ".setup-all, .setup-t tbody [tabindex='0']"; setSeveral(s); };
  const copyOne = (r: number, c: number, from: SetupProject) => {
    const there = columns[c], rel = rows[r];
    if (!there || !rel || busy) return;
    landing.current = cellAt(r, c);
    void files.copy(there, [{ rel, from }], who(there));
  };
  const copySeveral = () => {
    if (!target || !source || !chosen.length || busy) return;
    const from = source.c;
    void files.copy(target, chosen.map((rel) => ({ rel, from })), who(target)).then(() => step(null));
  };

  /** Said when several are copied and package.json is lacking too. */
  const alone = !!source && hasIt(lists[columns.indexOf(source.c)], OWN_FILE) && !hasIt(lists[to], OWN_FILE);
  const list = several && target && (
    <div class="setup-list">
      {sources.length > 1 && source ? <div class="setup-from">From <Segmented kind="choice" label="Copy from" value={source.c.project.id} onChange={(id) => setSeveral({ from: id, off: new Set() })} items={sources.map((s) => ({ value: s.c.project.id, label: <Name p={s.c.project} here={false} /> }))} /></div>
        : source && <p class="setup-from">From <Name p={source.c.project} here={false} /></p>}
      <fieldset>
        <legend class="sr-only">Files to copy</legend>
        {lacks.map((rel) => <Checkbox key={rel} label={rel} checked={!several.off.has(rel)} disabled={busy} onChange={(on) => { const off = new Set(several.off); if (on) off.delete(rel); else off.add(rel); setSeveral({ ...several, off }); }} />)}
      </fieldset>
      {!lacks.length && <p class="muted">{`${capital(who(target))} has them all now.`}</p>}
      {alone && <p class="muted">{`${OWN_FILE} is not in this list, because its name and version are a project's own. It can be copied alone.`}</p>}
    </div>
  );
  const words = list && target ? {
    title: `Copy to ${who(target)}`, sub: `Only files that ${who(target)} does not have. Nothing there is replaced.`, width: 480,
    footer: <><Button disabled={busy} onClick={() => step(null)}>Back</Button>
      <Button kind="primary" disabled={busy || !chosen.length} busy={busy} onClick={copySeveral}>{busy ? "Copying…" : chosen.length === 1 ? "Copy 1 file" : `Copy ${chosen.length} files`}</Button></>,
  } : {
    title: "How projects are set up", sub: compared && `Compared with ${who(compared)}. Press another project's name to compare with that one.`, width: Math.max(560, 240 + columns.length * 170),
    footer: files.said || lacks.length ? <>
      <span class="setup-said" aria-hidden="true">{files.said}</span>
      {lacks.length > 0 && source && target && <Button kind="primary" class="setup-all" disabled={busy} onClick={() => step({ from: source.c.project.id, off: new Set() })}>{`${lacksWords(lacks.length, who(target))}…`}</Button>}
    </> : undefined,
  };
  return (
    <Dialog class="setup" {...words} onClose={close}>
      <div ref={root} class="setup-in">
        <span class="sr-only" role="status">{files.said}</span>
        {list || <>
        {rest.length > 0 && <div class="setup-bar"><Button size="sm" kind="ghost" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 252), y: r.bottom + 4 }); }}>{`${rest.length} more ${rest.length === 1 ? "project" : "projects"}`}</Button></div>}
        {!files.ready ? <div class="setup-wait"><Spinner color="var(--muted)" /></div>
          : !rows.length ? <Empty icon="sliders" title={lists.some((l) => l === "unread") ? "Some folders could not be read" : "No setup files yet"} sub="Files such as tsconfig.json, .editorconfig or a Dockerfile show here." />
          : <div class="setup-scroll">
            <table class="setup-t" role="grid" aria-label="How projects are set up">
              <thead><tr>
                <th scope="col"><span class="sr-only">File</span></th>
                {columns.map((c, i) => <th key={c.project.id} scope="col">
                  <button type="button" class="setup-h" aria-pressed={i === base} title={i === base ? `The others are compared with ${who(c)}` : `Compare with ${who(c)}`} onClick={() => setPick({ ...pick, base: c.project.id })}><Name p={c.project} here={c.project.id === here} /></button>
                </th>)}
              </tr></thead>
              <tbody {...grid.props}>
                {rows.map((rel, r) => {
                  const row = cells[r] ?? [], at = r * (columns.length + 1);
                  const more = row.flatMap((cell, c) => { const other = columns[c]; return cell.kind === "differs" && cell.settings && other ? [{ cell: cell.settings, column: c }] : []; }), open = more.length > 0 && pick.open.has(rel);
                  return <Fragment key={rel}>
                    <tr>
                      <th scope="row" data-grid-cell="">
                        {more.length ? <button type="button" data-grid-focus="" class="setup-f" tabIndex={grid.tabIndex(at)} aria-expanded={open} title={open ? undefined : "Show what differs"}
                          onClick={() => { const next = new Set(pick.open); if (open) next.delete(rel); else next.add(rel); setPick({ ...pick, open: next }); }}><Icon name={open ? "down" : "right"} size={10} /><span>{rel}</span></button>
                          : <span class="setup-f" data-grid-focus="" tabIndex={grid.tabIndex(at)}><span>{rel}</span></span>}
                      </th>
                      {row.map((cell, c) => <SetupCell key={columns[c]?.project.id} cell={cell} at={`${r}:${c}`} tab={grid.tabIndex(at + c + 1)} rel={rel}
                        {...(() => {
                          const there = columns[c], from = cell.kind === "missing" ? columns[copySource(rel, lists, c, base)] : undefined;
                          if (there && from) return { press: there.project.id === here ? "Copy here" : `Copy to ${who(there)}`, likely: there.project.id === here, about: `from ${who(from)}`, busy, onPress: () => copyOne(r, c, from) };
                          const [o, x] = files.opens(c), a = columns[o], b = columns[x];
                          return a && b && (cell.kind === "differs" || cell.kind === "written") ? { about: `Compare the one in ${who(a)} with the one in ${who(b)}`, onPress: () => { close(); setup.parts.current.compare(`${a.folder}/${rel}`, b.project, `${b.folder}/${rel}`); } } : {};
                        })()} />)}
                    </tr>
                    {open && <tr class="setup-more"><td colSpan={columns.length + 1}><div class="setup-details">{more.map(({ cell, column }) => {
                      const [o, x] = files.opens(column), ours = who(columns[o]), theirs = who(columns[x]), few = fewLines(cell);
                      return <section key={column} aria-label={`${rel}: ${ours} and ${theirs}`}>
                        <h3>{capital(ours)} · {capital(theirs)}</h3>
                        <ul>{few.lines.map((l) => { const words = lineWords(l, ours, theirs), cut = l.kind === "only" ? -1 : l.key.length; return <li key={words}>{cut < 0 ? words : <><b>{words.slice(0, cut)}</b>{words.slice(cut)}</>}</li>; })}</ul>
                        {few.more && <p class="muted">{few.more}</p>}
                      </section>;
                    })}</div></td></tr>}
                  </Fragment>;
                })}
              </tbody>
            </table>
          </div>}
        </>}
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={252} label="Show another project" onClose={() => setMenu(null)}>
        {rest.map((p) => <MenuItem key={p.project.id} onClick={() => { setMenu(null); setPick({ ...pick, columns: swapColumn(columns, p.project.id, [here, compared?.project.id]) }); }}><Name p={p.project} here={false} /></MenuItem>)}
      </Popover>}
    </Dialog>
  );
}

/** One cell: its word and mark, and what can be done about it. */
function SetupCell({ cell, at, tab, rel, press, likely, about, busy, onPress }: { cell: Cell; at: string; tab: 0 | -1; rel: string; /** The button beside "Missing". */ press?: string; /** Into the project the person is in. */ likely?: boolean; about?: string; busy?: boolean; onPress?: () => void }) {
  const words = CELL_WORDS[cell.kind], count = cell.kind === "differs" ? countWords(cell) : "";
  const inside = <><Mark kind={cell.kind} /><span class="setup-w">{words}</span>{count && <span class="setup-c num">{count}</span>}</>;
  const title = cell.kind === "skipped" ? SKIPPED_WORDS[cell.why] : cell.kind === "unknown" ? "This project's folder could not be read" : undefined;
  if (onPress && !press) return <td data-grid-cell="" data-cell={at} data-kind={cell.kind}><button type="button" class="setup-go" data-grid-focus="" tabIndex={tab} aria-label={`${words}${count ? ` ${count}` : ""}. ${about}: ${rel}`} title={about} onClick={onPress}>{inside}</button></td>;
  if (onPress) return <td data-grid-cell="" data-cell={at} data-kind={cell.kind}><span class="setup-s">{inside}</span><button type="button" class="setup-copy" data-here={likely ? "" : undefined} data-grid-focus="" tabIndex={tab} disabled={busy} aria-label={`${press} ${about}: ${rel}`} title={`${press} ${about}`} onClick={onPress}>{press}</button></td>;
  return <td data-grid-cell="" data-cell={at} data-kind={cell.kind} tabIndex={tab} title={title}><span class="setup-s">{inside}</span></td>;
}
