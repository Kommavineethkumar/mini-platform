import { Fragment, type ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Bars, Button, Card, Chip, ChipGroup, Icon, IconButton, KV, LinkButton, Pill, Sheet, Table, ago } from "@mini/kit";
import * as api from "../portal";
import { eventsPerHourLabel } from "../chartWords";
import { Async, CopyButton, EmptyState, Note, Page, QuietSelect, SaysFound, SearchBox, copyText, downloadText, toast, useBusy, useDebounced, useResource, useWidth, Who, PageHead, Steady } from "../kitx";
import { AUDIT_EXPORT_MAX, AUDIT_LIMIT, AUDIT_MAX } from "../portal";
import { auditCsv, auditMatchesTarget, csvFileName, csvRecords } from "../csv";
import { useSession } from "../session";
import { bare, fmtTime, hourlyBuckets, plural } from "../util";
import { auditAbout, auditBeyond, auditPackage, auditPerson, auditRuns, auditSentence, auditThing, auditWhere, auditWords, byDay, dayWords, isAuditNoun, runAbout, runWords, timeWords, type AuditNames, type AuditRun, type AuditSpot } from "../adminWords";
import { AUDIT_GROUPS, auditGroup, auditGroupCounts, eventMatches, portalTerms, type AuditGroup } from "../auditFilter";
import { usePackageNames } from "./common";
import { canOpenSection } from "../perms";
import type { AuditRow } from "../types";
import "./admin.css";

const RANGES = [{ value: "1h", label: "Last hour", ms: 3_600_000 }, { value: "24h", label: "Last 24 hours", ms: 86_400_000 }, { value: "7d", label: "Last 7 days", ms: 7 * 86_400_000 }, { value: "30d", label: "Last 30 days", ms: 30 * 86_400_000 }, { value: "all", label: "All time", ms: 0 }];
const START_RANGE = "24h";
/** The time as the sentence over the log says it: "in the last 24 hours". */
const rangeWords = (label: string, value: string): string => value === "all" ? "at any time" : `in the ${label.toLowerCase()}`;
/** What a link opened the log for, in words: the thing's own name is in the rows. */
const linkWords = (action = ""): string => `about one ${isAuditNoun(action) ? action.replace(/_/g, " ") : "thing"}`;

/** The recorded target ("task tsk_01a2…"), for the tooltip and Technical details: the table itself says names, not ids. */
const targetText = (r: AuditRow): string => [r.targetKind, r.targetId].filter(Boolean).join(" ");

/** From this width an event's details stand beside the log instead of over it. */
const BESIDE = 980;

/** A line of the table: one event, or the head of a run of equal ones. `within` marks an event shown under its run. */
type Line = AuditRun & { within?: boolean };
/** Under this width "What" has no column of its own and goes under "Did". */
const NARROW = 600;
/** Under this width the time has no column either and goes under the name. */
const SLIM = 480;

export function Audit() {
  const s = useSession();
  // Device and other detail links can change the filters while the log is already open.
  const linked = s.nav?.section === "audit" ? s.nav.params : {};
  return <ScopedAudit key={JSON.stringify([s.account, s.org.id, linked.action, linked.target, linked.actor, linked.range])} session={s} linked={linked} />;
}

function ScopedAudit({ session: s, linked }: { session: ReturnType<typeof useSession>; linked: Record<string, string> }) {
  const org = bare(s.org.id);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [actor, setActor] = useState(linked.actor ?? "");
  // The name that was pressed: someone who left is not in the list of people, but the log still names them.
  const [pressed, setPressed] = useState(() => (linked.actor ? s.nameOf(linked.actor) : ""));
  const [text, setText] = useState("");
  const [range, setRange] = useState(() => RANGES.find((r) => r.value === linked.range)?.value ?? START_RANGE);
  // What a link asked for, in the portal's own terms. The sentence says it, and Clear drops it.
  const [link, setLink] = useState(() => (linked.action || linked.target ? { action: linked.action, target: linked.target } : null));
  const [group, setGroup] = useState<AuditGroup>("all");
  const [open, setOpen] = useState<AuditRow | null>(null);
  const typed = useDebounced(text, 300);
  const ms = RANGES.find((r) => r.value === range)!.ms;
  const [exporting, wrapExport] = useBusy();
  const exportInFlight = useRef(false);
  // The portal filters by its own terms; words, names and emails are looked for here, in as many events as it will send at once.
  const terms = portalTerms(typed);
  const askAction = link?.action || terms.action, askTarget = link?.target || terms.target;
  const searching = !!typed.trim() && !(terms.action && terms.action === askAction) && !(terms.target && terms.target === askTarget);
  const limit = searching ? AUDIT_MAX : AUDIT_LIMIT;
  const filter = () => ({ actor: actor || undefined, action: askAction, target: askTarget, since: ms ? Date.now() - ms : undefined });
  const queryKey = JSON.stringify([actor, askAction, askTarget, range, limit]);
  const filterRevision = useRef(0);
  const renderedRevision = filterRevision.current;
  const changeFilter = (set: (value: string) => void) => (value: string) => {
    filterRevision.current++;
    set(value);
  };
  const audit = useResource(async () => ({ queryKey, rows: await api.audit(org, { ...filter(), limit }) }), [org, queryKey]);
  const settling = text !== typed;
  const res = {
    ...audit,
    reload: () => {
      filterRevision.current++;
      return audit.reload();
    },
    data: !settling && audit.data?.queryKey === queryKey ? audit.data.rows : undefined,
    error: settling ? null : audit.error,
    set: (value: AuditRow[]) => audit.set({ queryKey, rows: value }),
  };
  const current = !settling && !res.loading && !res.error && res.data !== undefined;
  const loaded = res.data ?? [];
  const appName = usePackageNames(loaded.map(auditPackage));
  // The portal records people, workspaces and projects by id alone; the session knows their names.
  const known: AuditNames = (kind, id) => {
    if (!id) return "";
    if (kind === "user") { const name = s.nameOf(id); return name === "Someone" ? "" : name; }
    const workspaces = s.org.workspaces ?? [];
    if (kind === "workspace") return workspaces.find((w) => bare(w.id) === bare(id))?.name ?? "";
    if (kind === "project") return workspaces.flatMap((w) => w.projects).find((p) => bare(p.id) === bare(id))?.name ?? "";
    return "";
  };
  const about = (r: AuditRow) => auditAbout(r, appName, known);
  const whoWords = (r: AuditRow) => r.actorKind === "agent" ? "Agent" : r.actorKind === "user" && r.actorUserId ? r.actor?.name ?? s.nameOf(r.actorUserId) : "System";
  const emailOf = (r: AuditRow) => (r.actorUserId && s.people.find((p) => p.userId === r.actorUserId)?.email) || "";
  const beyond = (r: AuditRow) => auditBeyond(r, appName, known);
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(new Set());
  const toggleRun = (key: string) => setOpenRuns((was) => { const next = new Set(was); if (!next.delete(key)) next.add(key); return next; });
  const lines = (day: AuditRow[]): Line[] => auditRuns(day).flatMap((run): Line[] =>
    run.rows.length > 1 && openRuns.has(run.key) ? [run, ...run.rows.map((r) => ({ key: r.id, first: r, rows: [r], within: true }))] : [run]);
  const lineAbout = (l: Line) => runAbout(l.rows.map(beyond));
  const press = (l: Line) => (l.rows.length > 1 ? toggleRun(l.key) : setOpen(l.first));
  const [whole, wholeWidth] = useWidth<HTMLDivElement>();
  const beside = wholeWidth >= BESIDE;
  const logBox = useRef<HTMLDivElement | null>(null);
  const wholeLog = useCallback((el: HTMLDivElement | null) => { logBox.current = el; whole(el); }, [whole]);
  const [log, logWidth] = useWidth<HTMLDivElement>();
  const narrow = logWidth > 0 && logWidth <= NARROW, slim = narrow && logWidth <= SLIM;
  const when = (l: Line, cls: string) => <span class={`num muted ${cls}${l.within ? " adm-run-in" : ""}`} title={fmtTime(l.first.at)}>{timeWords(l.first.at)}</span>;
  /** A name in the log: pressing it leaves only what that person did. */
  const person = (id: string, name: string, size: number, sub?: ComponentChildren) => (bare(id) === bare(actor) ? <Who name={name} size={size} sub={sub} />
    : <button type="button" class="adm-person" title={`Show only what ${name} did`} aria-label={`Show only what ${name} did`} onClick={(e) => { e.stopPropagation(); setPressed(name); changeFilter(setActor)(id); }}><Who name={name} size={size} sub={sub} /></button>);
  const lineWhat = (l: Line, cls: string) => {
    const who = l.rows.length === 1 ? auditPerson(l.first, known) : undefined;
    if (who) return <span class={cls} title={targetText(l.first)}>{person(who.id, who.name, 18)}{who.also && ` · ${who.also}`}</span>;
    const what = lineAbout(l); return what && <span class={cls} title={l.rows.length > 1 ? what : `${what} · ${targetText(l.first)}`}>{what}</span>;
  };
  const lineOpener = (l: Line) => {
    const isOpen = openRuns.has(l.key);
    return l.rows.length > 1
      ? <IconButton icon={isOpen ? "down" : "right"} label={`${isOpen ? "Hide" : "Show"} the ${l.rows.length} events in “${runWords(l)}”`} expanded={isOpen} onClick={(e) => { e.stopPropagation(); press(l); }} />
      : <IconButton icon="right" label={`Details of ${auditWords(l.first.action)} at ${fmtTime(l.first.at)}`} onClick={(e) => { e.stopPropagation(); press(l); }} />;
  };
  const columns: { key: string; title: ComponentChildren; width?: number; render: (l: Line) => ComponentChildren }[] = [
    ...(slim ? [] : [{ key: "t", title: "Time", width: narrow ? 92 : 110, render: (l: Line) => when(l, "") }]),
    { key: "a", title: slim ? "Who and when" : "Who", width: slim ? Math.round(logWidth * 0.36) : narrow ? Math.round(logWidth * 0.32) : 176, render: (l) => {
      const r = l.first;
      const under = slim && when(l, "adm-when");
      // Under an open run the person is on its line; the name stays for a screen reader.
      if (l.within) return <><span class="sr-only">{whoWords(r)}</span>{under}</>;
      return r.actorKind === "user" && r.actorUserId ? person(r.actorUserId, whoWords(r), 22, under || undefined) : <><Pill kind={r.actorKind === "agent" ? "agent" : "neutral"}>{whoWords(r)}</Pill>{under}</>;
    } },
    { key: "d", title: "Did", render: (l) => <><span title={l.first.action}>{runWords(l)}</span>{narrow && lineWhat(l, "muted adm-about")}</> },
    ...(narrow ? [] : [{ key: "w", title: "What", render: (l: Line) => lineWhat(l, "muted") }]),
    { key: "o", title: <span class="sr-only">Details</span>, width: 44, render: lineOpener },
  ];
  // Older portals ignore `target`, so the rows are always checked against it here as well.
  const matched = loaded.filter((r) => (!link?.target || auditMatchesTarget(r, link.target)) && (!searching || eventMatches(r, typed, `${about(r)} ${whoWords(r)} ${emailOf(r)}`)) && (!terms.target || auditMatchesTarget(r, terms.target)));
  // The chips keep their last counts while a changed filter loads, so the row under the pointer does not jump away.
  const counts = useRef(auditGroupCounts([]));
  if (res.data !== undefined) counts.current = auditGroupCounts(matched);
  const chips = AUDIT_GROUPS.filter((g) => g.value === "all" || g.value === group || counts.current[g.value] > 0);
  const rows = group === "all" ? matched : matched.filter((r) => auditGroup(r.action) === group);
  // An event that the filters no longer show takes its details with it.
  const shown = open && rows.find((r) => r.id === open.id);
  const moved = useRef(false);
  /** The next event down (older) or up (newer). One inside a closed run opens the run, so its row is there to see. */
  const step = (by: 1 | -1) => {
    const at = rows.findIndex((r) => r.id === shown?.id), next = at < 0 ? undefined : rows[at + by];
    if (!next) return;
    const run = byDay(rows).flatMap((d) => auditRuns(d.rows)).find((x) => x.rows.length > 1 && x.rows.some((r) => r.id === next.id));
    if (run && !openRuns.has(run.key)) toggleRun(run.key);
    moved.current = true;
    setOpen(next);
  };
  const rowOfOpen = () => logBox.current?.querySelector<HTMLElement>('tbody tr[aria-current="true"]');
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    // Over the log the sheet keeps the focus; beside it the row takes it, so it scrolls into view and is read out.
    if (beside && !logBox.current?.querySelector("aside")?.contains(document.activeElement)) rowOfOpen()?.focus();
    else rowOfOpen()?.scrollIntoView?.({ block: "nearest" });
  });
  const closeDetails = () => { const row = beside ? rowOfOpen() : null; setOpen(null); row?.focus(); };
  const onLogKey = (e: KeyboardEvent) => {
    if (!beside || !shown || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.target as HTMLElement).closest("input, select, textarea")) return;
    if (e.key === "Escape") closeDetails();
    else if (e.key === "ArrowDown") step(1);
    else if (e.key === "ArrowUp") step(-1);
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  const pickGroup = (next: AuditGroup) => { filterRevision.current++; setGroup(next); };
  const cutOff = loaded.length >= limit;
  const filtered = !!actor || !!link || !!text.trim() || group !== "all";
  const clearFilters = () => { filterRevision.current++; setActor(""); setLink(null); setText(""); setGroup("all"); };
  /** The sentence alone, back to how it starts. */
  const clearSentence = () => { filterRevision.current++; setActor(""); setLink(null); setRange(START_RANGE); };
  const clearButton = filtered ? <Button onClick={clearFilters}>Clear filters</Button> : undefined;

  /** The portal can apply neither a search for words nor a kind chip, so then the export is what the page shows. */
  const shownOnly = searching || group !== "all";
  /** The portal's own export (up to AUDIT_EXPORT_MAX rows) when it can apply the same filters, otherwise the rows shown. */
  const exportCsv = () => {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    return wrapExport(async () => {
      const isCurrent = () => active.current && renderedRevision === filterRevision.current;
      if (!isCurrent() || !current || !rows.length) return;
      const name = csvFileName("audit", s.org.name);
      let csv: string | null = null, server = false;
      if (!shownOnly) {
        try { csv = await api.auditCsvExport(org, { ...filter(), limit: AUDIT_EXPORT_MAX }); server = csv !== null; } catch { /* fall back to the rows on screen */ }
      }
      if (!isCurrent()) return;
      if (csv === null) csv = auditCsv(rows, s.nameOf);
      const count = server ? Math.max(0, csvRecords(csv) - 1) : rows.length;
      const what = `${count} event${count === 1 ? "" : "s"}`;
      if (downloadText(name, csv)) { toast(server ? `Exported ${what} to ${name}` : `Exported the ${what} shown to ${name}`); return; }
      const copied = await copyText(csv);
      if (isCurrent()) toast(copied ? "Downloads are blocked here. Copied the CSV instead." : "Could not export. Try again from a full-page Portal view.", "error");
    }).finally(() => { exportInFlight.current = false; });
  };

  const hourly = hourlyBuckets(rows.map((r) => r.at));
  const peak = Math.max(0, ...hourly);
  const peakAt = hourly.indexOf(peak);
  const peakHour = new Date(Date.now() - (23 - peakAt) * 3_600_000);

  const whoOf = (r: AuditRow): ComponentChildren => (r.actorKind === "user" ? <Who name={whoWords(r)} size={20} /> : whoWords(r));
  const sentenceOf = (r: AuditRow) => auditSentence(r.actorKind === "agent" ? "An agent" : whoWords(r) === "System" ? "The system" : whoWords(r), r.action, beyond(r));

  /** A name that opens its page, where this person can open that page. */
  const spot = ({ name, to }: AuditSpot): ComponentChildren => (to && canOpenSection(to.section, s.role, s.isOperator)
    ? <LinkButton size="inline" onClick={() => s.go(to.section, to.params)}>{name}</LinkButton> : name);
  const detailsOf = (r: AuditRow) => {
    const thing = auditThing(r, known), where = auditWhere(r, known, beyond(r));
    return { who: whoOf(r), about: thing && spot(thing), where: where.map((w, i) => <Fragment key={w.name}>{i > 0 && " · "}{spot(w)}</Fragment>) };
  };

  const actorOptions = [{ value: "", label: "Anyone" }, ...s.people.map((p) => ({ value: p.userId, label: p.name || p.email }))];
  if (actor && !actorOptions.some((o) => o.value === actor)) actorOptions.push({ value: actor, label: pressed });

  return (
    <Page>
      <PageHead title="Activity" sub="Every admin, member, agent and system action in this organisation. No secret values are ever logged."
        right={<><IconButton icon="refresh" label="Refresh" onClick={() => res.reload()} />
          <Button icon="download" disabled={!current || !rows.length || exporting} onClick={exportCsv} title={shownOnly ? "Saves the events shown" : `Saves up to ${AUDIT_EXPORT_MAX.toLocaleString()} events with the same filters`}>{exporting ? "Exporting…" : "Export CSV"}</Button></>} />
      <div class="portal-toolbar" role="search" aria-label="Filter activity">
        <SearchBox value={text} onInput={changeFilter(setText)} placeholder="Search by person, email or action" page />
      </div>
      {/* One kind of activity needs no choice between kinds. */}
      {(chips.length > 2 || group !== "all") && <ChipGroup label="Kind of activity">
        {chips.map((g) => <Chip key={g.value} pressed={group === g.value} count={counts.current[g.value]} onClick={() => pickGroup(g.value)}>{g.label}</Chip>)}
      </ChipGroup>}
      <fieldset class="portal-sentence" aria-label="Whose activity, and when">
        <QuietSelect label="Who" value={actor} set={!!actor} words={(name) => (link ? name : `${name},`)} options={actorOptions} onChange={changeFilter(setActor)} />
        {link && <span>{linkWords(link.action)},</span>}
        <QuietSelect label="Time range" value={range} set={range !== START_RANGE} words={rangeWords} options={RANGES.map(({ value, label }) => ({ value, label }))} onChange={changeFilter(setRange)} />
        {(!!actor || !!link || range !== START_RANGE) && <LinkButton tone="muted" onClick={clearSentence}>Clear</LinkButton>}
      </fieldset>
      <SaysFound text={filtered && current ? (rows.length ? `${plural(rows.length, "event")} found` : "No events match") : ""} />
      <Card style={{ padding: "var(--sp-3) var(--sp-4)", display: "flex", alignItems: "center", gap: "var(--sp-2) 18px", flexWrap: "wrap" }}>
        <div class="cap adm-keep">Events per hour</div>
        <div style={{ flex: "1 1 200px", minWidth: 0, maxWidth: 360, overflow: "hidden", display: "flex", justifyContent: "flex-end" }}><Bars label={current ? eventsPerHourLabel(hourly) : "Events per hour: count not confirmed"} values={hourly} width={360} height={44} highlight={peak > 0 ? peakAt : undefined} /></div>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{!current ? "Event count not confirmed" : peak > 0 ? `Peak ${peak} at ${new Date(peakHour.setMinutes(0, 0, 0)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : `No events in the last ${range === "1h" ? "hour" : "24 hours"}`}</div>
      </Card>
      {cutOff && <Note icon="info">{searching
        ? <>Looked through the latest <span class="num">{limit.toLocaleString()}</span> events. There may be older ones: pick a person or a shorter time range to reach them.</>
        : <>Showing the latest <span class="num">{limit}</span> events. Older ones match too: narrow the time range or the filters to reach them.</>}</Note>}
      <Steady busy={res.data === undefined}><Async res={res} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="history" title="No events match" sub={filtered ? "Widen the time range or clear the filters." : "Widen the time range to see older ones."} action={clearButton} />}>
        {() => rows.length === 0 && matched.length > 0 ? <EmptyState icon="filter" title="No events of this kind" sub="The time range and filters above still match events of other kinds." action={<Button onClick={() => pickGroup("all")}>Show all kinds</Button>} />
          : rows.length === 0 ? <EmptyState icon="filter" title="No events match" sub={`None of the ${loaded.length.toLocaleString()} events loaded mention “${typed.trim()}”.`} action={clearButton} /> : (
          <div ref={wholeLog} class={beside && shown ? "adm-log beside" : "adm-log"} onKeyDownCapture={onLogKey}>
          <div ref={log} class={`portal-table portal-audit${narrow ? " narrow" : ""}`}>
          <div class="muted adm-table-note" aria-live="polite"><span class="num">{rows.length}</span> event{rows.length === 1 ? "" : "s"}{typed.trim() ? ` with “${typed.trim()}”` : ""}. Select a row for its details.</div>
          {byDay(rows).map((d, i) => <section key={d.day} class="adm-day" aria-label={dayWords(d.day)}>
          <h2 class="adm-day-head">{dayWords(d.day)} <span class="num muted">{plural(d.rows.length, "event")}</span></h2>
          {/* The first table names the columns; the others line up under it and keep theirs for a screen reader. */}
          <div class={i ? "adm-day-more" : undefined}><Table label={`Audit events, ${dayWords(d.day)}`} rows={lines(d.rows)} rowKey={(l) => l.key}
            onRowClick={press} selected={(l) => l.rows.length === 1 && l.first.id === open?.id} columns={columns} /></div>
          </section>)}
          </div>
          {beside && shown && <aside class="card adm-event" aria-label="Event details">
            <EventDetails row={shown} sentence={sentenceOf(shown)} {...detailsOf(shown)}
              head={<><Steps rows={rows} row={shown} onStep={step} /><IconButton icon="x" label="Close details" onClick={closeDetails} /></>} />
          </aside>}
          </div>
        )}
      </Async></Steady>
      {!beside && shown && (
        <Sheet title={sentenceOf(shown)} label="Event details" onClose={closeDetails}
          footer={<><Steps rows={rows} row={shown} onStep={step} /><span style={{ flex: 1 }} /><Button onClick={closeDetails}>Close</Button></>}>
          <EventDetails row={shown} {...detailsOf(shown)} />
        </Sheet>
      )}
    </Page>
  );
}

/** To the newer and the older event, for a hand; the arrow keys do the same beside the log. */
function Steps({ rows, row, onStep }: { rows: readonly AuditRow[]; row: AuditRow; onStep: (by: 1 | -1) => void }) {
  const at = rows.findIndex((r) => r.id === row.id);
  return <span style={{ display: "inline-flex" }}>
    <IconButton icon="up" label="Newer event" disabled={at <= 0} onClick={() => onStep(-1)} />
    <IconButton icon="down" label="Older event" disabled={at < 0 || at >= rows.length - 1} onClick={() => onStep(1)} />
  </span>;
}

/** One event: what happened as a sentence, then who, when and where, then the record as it was written. */
function EventDetails({ row, sentence, who, about, where, head }: { row: AuditRow; sentence?: string; who: ComponentChildren; about?: ComponentChildren; where: ComponentChildren[]; head?: ComponentChildren }) {
  const record = JSON.stringify(row, null, 2);
  return <>
    {head && <div class="adm-event-head">{head}</div>}
    {sentence && <h2 class="adm-event-said" aria-live="polite">{sentence}</h2>}
    <KV keyWidth={80} rows={[
      ["Who", who],
      ["When", `${fmtTime(row.at)} (${ago(row.at)})`],
      ...(about ? [["About", about] as [string, ComponentChildren]] : []),
      ...(where.length ? [["Where", where] as [string, ComponentChildren]] : []),
    ]} />
    <details class="adm-tech">
      <summary>Technical details</summary>
      <pre class="mono" style={{ margin: 0, padding: "var(--sp-3) var(--sp-35)", borderRadius: "var(--r-lg)", background: "var(--wash)", fontSize: "var(--fs-sm)", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{record}</pre>
      <CopyButton text={record} label="Copy details" />
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}><Icon name="lock" size={12} /> Secret values are never written to the activity log.</div>
    </details>
  </>;
}
