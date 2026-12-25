import { useMemo, useRef } from "preact/hooks";
import { EmptyPanel, Icon, Pill, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { assigneeName, dueInfo, labelKind } from "./core";
import type { Column, FieldDef, Milestone, Person, Task } from "./core";
import { useDrawn, useSameProps } from "./drawn";
import { useViewPlace } from "@mini/kit/src/viewPlace";
import { sortTasks } from "./table";
import type { Sort } from "./table";
import { AssigneeMark, BlockedPill, NoMatches, RiskPills } from "./parts";
import { FieldReadout } from "./fields";
import { blockedByServer } from "./triage";
import { isDay, shortDay } from "./plan";
import { SinceLine } from "./SinceYou";
import { NewMark } from "./NewComments";
import { FollowMark } from "./useFollows";
import { WaitingMark } from "./OfflineNotes";
import { StepsBadge } from "./StepsBadge";
import { PickBox } from "./SelectBar";
import type { Several } from "./SelectBar";

/** The most custom fields shown as their own columns; the rest are in the task. */
const MAX_FIELD_COLUMNS = 4;

// Words for the built-in sort keys, so the table caption never reads a raw key.
const BUILT_IN_SORT_NAMES: Record<string, string> = { column: "Status", due: "Due", title: "Title", assignee: "Assignee", milestone: "Milestone" };
/** A dense, sortable list of the tasks on the board. Rows open the task; the status can be changed in place. */
export function TableView(p: {
  tasks: Task[]; columns: Column[]; defs: FieldDef[]; people: Person[]; today: string; sort: Sort | null; canWrite: boolean; selected: string | null;
  /** The filters that chose these tasks: when they change, the rows are other rows. */
  view?: string;
  filtered: boolean; /** What to say when the search or the filters leave nothing. */ noMatches?: ComponentChildren; total: number; addSlot?: ComponentChildren; milestones?: Milestone[]; personal?: boolean; doneColumn?: string;
  /** One surface (labs): "Also on: Notes, Launch canvas" for a linked card, else "". */
  alsoOn?: (taskId: string) => string;
  /** Since you last looked (Labs): a few words by task id while only those tasks are shown. */
  since?: ReadonlyMap<string, string> | null;
  /** Change several tasks (Labs): the selection. */
  several?: Several | undefined;
  onSort: (key: string) => void; onOpen: (t: Task) => void; onStatus: (t: Task, column: string) => void;
}) {
  const defs = p.defs.slice(0, MAX_FIELD_COLUMNS);
  const customSortKey = p.sort?.key.startsWith("field:") ? p.sort.key : undefined;
  const sortedField = customSortKey ? defs.find(d => `field:${d.id}` === customSortKey) : undefined;
  // Pause the sort while its column is absent without overwriting the board's remembered preference.
  // On a personal board every task is yours, so the column of names is there only once a bot or an agent has one.
  const showWho = !p.personal || p.tasks.some((t) => t.assignee || t.assigneeLabel);
  const sort = (customSortKey && !sortedField) || (p.sort?.key === "assignee" && !showWho) ? null : p.sort;
  const rows = useMemo(() => sortTasks(p.tasks, sort, { columns: p.columns, defs: p.defs, people: p.people, milestones: p.milestones }), [p.tasks, sort, p.columns, p.defs, p.people, p.milestones]);
  const body = useRef<HTMLTableSectionElement>(null);
  useListMotion(body, rows.map((t) => t.id), { view: p.view });
  const wrap = useRef<HTMLDivElement>(null);
  useViewPlace(wrap, p.view ?? "", p.filtered);
  // A long table draws a part of itself.
  const drawn = useDrawn(rows, { scroller: wrap, guessPx: 38, keep: p.selected, itemOf: (el) => el.closest<HTMLElement>("tr[data-flip-key]")?.dataset.flipKey });
  const same = useSameProps(p);
  const gap = <tr {...drawn.gapProps} key={drawn.gapProps.key} class="tv-gap"><td style={{ height: drawn.gapPx }} /></tr>;
  const msName = (t: Task) => (t.milestoneId ? p.milestones?.find((m) => m.id === t.milestoneId)?.title ?? null : null);
  const showMs = (p.milestones?.length ?? 0) > 0 || p.tasks.some((t) => t.milestoneId);
  const colName = (id: string) => p.columns.find((c) => c.id === id)?.name ?? "Unknown column";
  const head = (key: string, title: string, cls = "") => {
    const direction = sort?.key === key ? sort.dir : undefined;
    return (
      <th scope="col" class={cls} aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" class={`tv-sort${direction ? " on" : ""}`} onClick={() => p.onSort(key)}>
          <span>{title}</span>
          <span class="tv-arrow" aria-hidden="true"><Icon name={direction === "desc" ? "down" : "up"} size={12} /></span>
        </button>
      </th>
    );
  };
  return (
    <div class="tv-wrap" ref={wrap}>
      {p.addSlot}
      <table class={`tv${p.several?.on ? " can-pick" : ""}`} data-picking={p.several?.picking || p.several?.selected.length ? "" : undefined}>
        <caption class="tb-sr">Tasks{sort ? `, sorted by ${sortedField?.name ?? BUILT_IN_SORT_NAMES[sort.key] ?? sort.key} ${sort.dir === "asc" ? "ascending" : "descending"}` : ""}</caption>
        <thead>
          <tr>
            {head("title", "Title", "tv-c-title")}
            {head("column", "Status", "tv-c-status")}
            {showWho && head("assignee", "Assignee", "tv-c-assignee")}
            {head("due", "Due", "tv-c-due")}
            {showMs && head("milestone", "Milestone", "tv-c-ms")}
            {defs.map((d) => head(`field:${d.id}`, d.name, "tv-c-field"))}
          </tr>
        </thead>
        <tbody ref={body} onFocusCapture={drawn.onFocus}>
          {drawn.items.flatMap((t, i) => {
            const row = same(t.id, () => {
            const completed = t.column === p.doneColumn;
            const due = completed ? null : dueInfo(t.due, p.today);
            const target = completed && isDay(t.due) ? t.due : null;
            const date = () => target ? <time class="due" dateTime={target} title={`Target date ${target}`}>Target {shortDay(target)}</time>
              : due && <span class={`due ${due.tone}`}>{due.label}</span>;
            const who = assigneeName(t);
            // On a personal board every task is yours: as on its cards, an unassigned row names nobody.
            const unowned = !!p.personal && !t.assignee && !t.assigneeLabel;
            const milestone = msName(t);
            const labels = blockedByServer(t) ? t.labels.filter((l) => l.trim().toLowerCase() !== "blocked") : t.labels;
            const also = p.alsoOn?.(t.id) ?? "";
            return (
              <tr key={t.id} data-flip-key={t.id} class={p.selected === t.id ? "sel" : ""} data-picked={p.several?.has(t.id) ? "" : undefined} onClick={(e) => {
                // The whole row lights up under the pointer, so all of it opens the task; the title button is the keyboard's way in.
                if ((e.target as Element).closest("button, select, a") || window.getSelection()?.toString()) return;
                if (!p.several?.took(t, e)) p.onOpen(t);
              }}>
                {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole lint/a11y/useFocusableInteractive lint/a11y/useSemanticElements: the task names its row; a th would take the column heads' look, and a row header takes no focus. */}
                <td class="tv-c-title" role="rowheader">
                  {p.several && <PickBox several={p.several} task={t} />}
                  <button type="button" class="tv-open" data-task={t.id} aria-pressed={p.several?.picking ? p.several.has(t.id) : undefined} onClick={(e) => { if (!p.several?.took(t, e)) p.onOpen(t); }}>{t.title}</button>
                  <span class="tv-tags">
                    <BlockedPill task={t} />
                    <RiskPills task={t} personal={p.personal} />
                    <StepsBadge task={t} />
                    {labels.map((l) => <Pill key={l} kind={labelKind(l)}>{l}</Pill>)}
                    <NewMark taskId={t.id} alone />
                    <FollowMark taskId={t.id} /><WaitingMark taskId={t.id} />
                    {showMs && milestone && <span class="t-ms tv-ms-in" title={`Milestone: ${milestone}`}><Icon name="flag" size={12} /><span class="ell">{milestone}</span></span>}
                  </span>
                  {also && <span class="t-also tv-also"><Icon name="link" size={12} /> {also}</span>}
                  <SinceLine words={p.since?.get(t.id)} />
                  <span class="tv-sub">{unowned ? null : who}{due || target ? <>{unowned ? null : " · "}{date()}</> : null}{milestone ? <>{unowned && !due && !target ? null : " · "}{milestone}</> : null}</span>
                </td>
                <td class="tv-c-status">
                  {p.canWrite
                    ? <select class="inp sm tv-status" aria-label={`Status of ${t.title}`} value={t.column} onChange={(e) => {
                        const next = e.currentTarget.value;
                        e.currentTarget.value = t.column; // A selection is a request; keep showing the board's current status.
                        p.onStatus(t, next);
                      }}>
                        {p.columns.map((c) => <option value={c.id}>{c.name}</option>)}
                      </select>
                    : <span>{colName(t.column)}</span>}
                </td>
                {showWho && <td class="tv-c-assignee">{unowned ? <span class="muted">—</span> : <span class="tv-who"><AssigneeMark task={t} size={18} /><span class="ell">{who}</span></span>}</td>}
                <td class="tv-c-due num">{date() ?? <span class="muted">—</span>}</td>
                {showMs && <td class="tv-c-ms">{milestone
                  ? <span class="t-ms" title={`Milestone: ${milestone}`}><Icon name="flag" size={12} /><span class="ell">{milestone}</span></span>
                  : <span class="muted">{t.milestoneId ? "Linked milestone name unavailable" : "—"}</span>}</td>}
                {defs.map((d) => <td key={d.id} class="tv-c-field"><FieldReadout def={d} value={t.fields?.[d.id]} people={p.people} today={p.today} /></td>)}
              </tr>
            );
            });
            return drawn.gap && i === drawn.head ? [gap, row] : [row];
          })}
          {drawn.gap > 0 && !drawn.foot && gap}
        </tbody>
      </table>
      {rows.length === 0 && (p.filtered && p.total > 0 ? p.noMatches ?? <NoMatches /> : <EmptyPanel size="compact" icon={null} title="No tasks yet." />)}
    </div>
  );
}
