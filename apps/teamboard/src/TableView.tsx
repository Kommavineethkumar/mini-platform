import { useMemo } from "preact/hooks";
import { EmptyPanel, Icon, Pill } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { assigneeName, dueInfo, labelKind } from "./core";
import type { Column, FieldDef, Milestone, Person, Task } from "./core";
import { sortTasks } from "./table";
import type { Sort } from "./table";
import { AssigneeMark, BlockedPill, RiskPills } from "./parts";
import { FieldReadout } from "./fields";
import { blockedByServer } from "./triage";
import { isDay, shortDay } from "./plan";

/** The most custom fields shown as their own columns; the rest are in the task. */
const MAX_FIELD_COLUMNS = 4;

// Words for the built-in sort keys, so the table caption never reads a raw key.
const BUILT_IN_SORT_NAMES: Record<string, string> = { column: "Status", due: "Due", title: "Title", assignee: "Assignee", milestone: "Milestone" };
/** A dense, sortable list of the tasks on the board. Rows open the task; the status can be changed in place. */
export function TableView(p: {
  tasks: Task[]; columns: Column[]; defs: FieldDef[]; people: Person[]; today: string; sort: Sort | null; canWrite: boolean; selected: string | null;
  filtered: boolean; total: number; addSlot?: ComponentChildren; milestones?: Milestone[]; personal?: boolean; doneColumn?: string;
  /** One surface (labs): "Also on: Notes, Launch canvas" for a linked card, else "". */
  alsoOn?: (taskId: string) => string;
  onSort: (key: string) => void; onOpen: (t: Task) => void; onStatus: (t: Task, column: string) => void;
}) {
  const defs = p.defs.slice(0, MAX_FIELD_COLUMNS);
  const customSortKey = p.sort?.key.startsWith("field:") ? p.sort.key : undefined;
  const sortedField = customSortKey ? defs.find(d => `field:${d.id}` === customSortKey) : undefined;
  // Pause the sort while its column is absent without overwriting the board's remembered preference.
  const sort = customSortKey && !sortedField ? null : p.sort;
  const rows = useMemo(() => sortTasks(p.tasks, sort, { columns: p.columns, defs: p.defs, people: p.people, milestones: p.milestones }), [p.tasks, sort, p.columns, p.defs, p.people, p.milestones]);
  const msName = (t: Task) => (t.milestoneId ? p.milestones?.find((m) => m.id === t.milestoneId)?.title ?? null : null);
  const showMs = (p.milestones?.length ?? 0) > 0 || p.tasks.some((t) => t.milestoneId);
  const colName = (id: string) => p.columns.find((c) => c.id === id)?.name ?? "Unknown column";
  const head = (key: string, title: string, cls = "") => {
    const direction = sort?.key === key ? sort.dir : undefined;
    return (
      <th scope="col" class={cls} aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" class={`tv-sort${direction ? " on" : ""}`} onClick={() => p.onSort(key)}>
          <span>{title}</span>
          <span class="tv-arrow" aria-hidden="true">{direction && <Icon name={direction === "asc" ? "up" : "down"} size={11} />}</span>
        </button>
      </th>
    );
  };
  return (
    <div class="tv-wrap">
      {p.addSlot}
      <table class="tv">
        <caption class="tb-sr">Tasks{sort ? `, sorted by ${sortedField?.name ?? BUILT_IN_SORT_NAMES[sort.key] ?? sort.key} ${sort.dir === "asc" ? "ascending" : "descending"}` : ""}</caption>
        <thead>
          <tr>
            {head("title", "Title", "tv-c-title")}
            {head("column", "Status", "tv-c-status")}
            {head("assignee", "Assignee", "tv-c-assignee")}
            {head("due", "Due", "tv-c-due")}
            {showMs && head("milestone", "Milestone", "tv-c-ms")}
            {defs.map((d) => head(`field:${d.id}`, d.name, "tv-c-field"))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const completed = t.column === p.doneColumn;
            const due = completed ? null : dueInfo(t.due, p.today);
            const target = completed && isDay(t.due) ? t.due : null;
            const date = () => target ? <time class="due" dateTime={target} title={`Target date ${target}`}>Target {shortDay(target)}</time>
              : due && <span class={`due ${due.tone}`}>{due.label}</span>;
            const who = assigneeName(t);
            const milestone = msName(t);
            const labels = blockedByServer(t) ? t.labels.filter((l) => l.trim().toLowerCase() !== "blocked") : t.labels;
            const also = p.alsoOn?.(t.id) ?? "";
            return (
              <tr key={t.id} class={p.selected === t.id ? "sel" : ""}>
                {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole lint/a11y/useFocusableInteractive lint/a11y/useSemanticElements: the task names its row; a th would take the column heads' look, and a row header takes no focus. */}
                <td class="tv-c-title" role="rowheader">
                  <button type="button" class="tv-open" data-task={t.id} onClick={() => p.onOpen(t)}>{t.title}</button>
                  <span class="tv-tags">
                    <BlockedPill task={t} />
                    <RiskPills task={t} personal={p.personal} />
                    {labels.map((l) => <Pill key={l} kind={labelKind(l)}>{l}</Pill>)}
                  </span>
                  {also && <span class="t-also tv-also"><Icon name="link" size={11} /> {also}</span>}
                  <span class="tv-sub">{who}{due || target ? <> · {date()}</> : null}{milestone ? <> · {milestone}</> : null}</span>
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
                <td class="tv-c-assignee"><span class="tv-who"><AssigneeMark task={t} size={18} /><span class="ell">{who}</span></span></td>
                <td class="tv-c-due num">{date() ?? <span class="muted">—</span>}</td>
                {showMs && <td class="tv-c-ms">{milestone
                  ? <span class="t-ms" title={`Milestone: ${milestone}`}><Icon name="flag" size={11} /><span class="ell">{milestone}</span></span>
                  : <span class="muted">{t.milestoneId ? "Linked milestone name unavailable" : "—"}</span>}</td>}
                {defs.map((d) => <td key={d.id} class="tv-c-field"><FieldReadout def={d} value={t.fields?.[d.id]} people={p.people} today={p.today} /></td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <EmptyPanel size="compact" icon={null} title={p.filtered && p.total > 0 ? "No tasks match the filters." : "No tasks yet."} />}
    </div>
  );
}
