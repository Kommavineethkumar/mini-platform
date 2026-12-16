// Spending: what the agent's runs used and cost, by day, by model and by chat, for today, 7 days, 30 days or all the runs
// Mini lists, with the table on screen saved as a CSV file. A secondary view: a row under the header's More… and an
// entry in the app's search ("Open Spending"), and its own route (the manifest's `spend` view). It only reads.
import { Button, Empty, Icon, LinkButton, Segmented, Skeleton, Table, Tabs } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { SPEND_GROUPS, SPEND_PERIODS, costText, dayOf, spendCsv, spendOverview, spendRows, type SpendGroup, type SpendPeriod, type SpendRow, type SpendRun } from "../core/spend";
import { MAX_LISTED_RUNS, type AgentStore } from "../core/store";
import { modelKey } from "../core/tools";
import type { RunSummary } from "../core/types";
import { inShell, kTokens, toastError } from "./common";
import type { Controller } from "./controller";
import { downloadText } from "./export";

export interface SpendData {
  runs: SpendRun[];
  chatTitles: ReadonlyMap<string, string>;
  modelNames: ReadonlyMap<string, string>;
  /** How many runs Mini keeps listed: a list this long means older runs exist that are not counted. */
  historyLimit: number;
}
/** What the view needs from the app: the runs, the clock, a way to save a file and a way to say how it went. */
export interface SpendSource {
  load(): Promise<SpendData>;
  now(): number;
  save(name: string, csv: string): boolean;
  notify(text: string, ok: boolean): void;
}

/** The most run records read to fill in a cost that an older list entry does not carry. */
export const SPEND_BACKFILL_MAX = 200;
const BACKFILL_BATCH = 25;
const GOING = new Set<RunSummary["status"]>(["running", "waiting"]);

/**
 * The listed runs with their cost. A list entry written before entries carried the cost has none, so the newest
 * `SPEND_BACKFILL_MAX` of those are read from the run's own record, a batch at a time. Whatever still has no cost after
 * that is shown as "not recorded". Runs still going and sub-agent runs are not read: the first gets its cost when its
 * entry is next written, the second is not counted at all.
 */
export async function loadSpendRuns(store: Pick<AgentStore, "listRuns" | "getRuns">): Promise<SpendRun[]> {
  const runs: SpendRun[] = (await store.listRuns()).map((r) => ({ ...r }));
  const missing = runs.filter((r) => !r.cost && !r.parentRunId && !GOING.has((r as RunSummary).status)).slice(0, SPEND_BACKFILL_MAX);
  for (let i = 0; i < missing.length; i += BACKFILL_BATCH) {
    const batch = missing.slice(i, i + BACKFILL_BATCH);
    const found = await store.getRuns(batch.map((r) => r.id));
    for (const r of batch) {
      const cost = found.get(r.id)?.cost;
      if (cost) r.cost = { usd: cost.usd, unpriced: !!cost.unpriced };
    }
  }
  return runs;
}

/** The view's source in the app: the store's runs, the chat list's titles and the model names the app has loaded. */
export function spendSource(c: Controller): SpendSource {
  return {
    async load() {
      const [runs, chats] = await Promise.all([loadSpendRuns(c.store), c.store.listConversations().catch(() => [])]);
      return {
        runs,
        chatTitles: new Map(chats.map((x) => [x.id, x.title])),
        modelNames: new Map(c.state.models.filter((m) => m.name).map((m) => [modelKey(m), m.name as string])),
        historyLimit: MAX_LISTED_RUNS,
      };
    },
    now: () => Date.now(),
    save: (name, csv) => downloadText(name, csv, "text/csv;charset=utf-8"),
    notify: (text, ok) => {
      if (!ok) return toastError(c, text);
      try { c.mini.ui.toast(text); } catch { /* outside the shell */ }
    },
  };
}

/** The page in the app: the view over the app's own store. */
export function SpendPage({ c }: { c: Controller }) {
  const source = useMemo(() => spendSource(c), [c]);
  return <Spend source={source} />;
}

const ROWS_AT_FIRST = 10;
const slug = (label: string) => label.toLowerCase().replace(/\s+/g, "-");
const dayWords = (key: string) => {
  const d = new Date(`${key}T12:00:00`);
  return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
};

export function Spend({ source }: { source: SpendSource }) {
  const [period, setPeriod] = useState<SpendPeriod>("7d");
  const [group, setGroup] = useState<SpendGroup>("day");
  const [data, setData] = useState<SpendData>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [now, setNow] = useState(() => source.now());
  const load = () => {
    setBusy(true);
    source.load().then(
      (d) => { setData(d); setNow(source.now()); setFailed(false); setBusy(false); },
      () => { setFailed(true); setBusy(false); },
    );
  };
  useEffect(() => { load(); }, [source]);
  useEffect(() => setAll(false), [period, group]);
  const overview = useMemo(() => (data ? spendOverview(data.runs, { period, now, chatTitles: data.chatTitles, modelNames: data.modelNames }) : undefined), [data, period, now]);
  const hosted = inShell();
  const periodLabel = SPEND_PERIODS.find((p) => p.value === period)?.label ?? "";
  const groupInfo = SPEND_GROUPS.find((g) => g.value === group) ?? { value: group, label: "By day", column: "Day" };
  const rows = overview ? spendRows(overview, group) : [];
  const shown = all ? rows : rows.slice(0, ROWS_AT_FIRST);
  const exportCsv = () => {
    if (!overview) return;
    const name = `agent-spending-${slug(periodLabel)}-${slug(groupInfo.label)}-${dayOf(now)}.csv`;
    if (source.save(name, spendCsv(overview, group))) source.notify(`Saved the table as ${name}`, true);
    else source.notify("Could not save the table as a file here.", false);
  };
  const total = overview?.total;
  // The list is full: there are, or soon will be, older runs it no longer holds.
  const cut = data && data.runs.length >= data.historyLimit ? data.historyLimit : undefined;
  return (
    <div class="ag-scroll" data-mini-region="spend" data-mini-region-label="Spending">
      <div class="ag-thread" style={{ maxWidth: 820 }}>
        <div class="tasks-head">
          {!hosted && <Icon name="chart" size={18} color="var(--agent)" />}
          <h1 class={hosted ? "visually-hidden" : "t-head"} style={{ margin: 0 }}>Spending</h1>
          <span style={{ flex: 1 }} />
          <Segmented items={SPEND_PERIODS.map((p) => ({ value: p.value, label: p.label }))} value={period} onChange={setPeriod} label="Period" />
        </div>
        {failed && (
          <div class="trow">
            <span role="status">{busy ? "Loading spending…" : "Couldn’t load spending."}{data ? " Showing what was loaded last." : ""}</span>
            <Button size="sm" disabled={busy} onClick={load}>Retry</Button>
          </div>
        )}
        {!overview || !total ? (!failed && <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }} aria-label="Loading spending" role="status"><Skeleton width="40%" height={18} /><Skeleton /><Skeleton /></div>)
          : total.runs === 0 ? <Empty icon="chart" title="No runs in this period" sub={period === "all" ? "When the agent has done some work, what it used and cost shows here." : "Pick a longer period to see earlier runs."} />
          : (
            <>
              <section class="tasks-group" aria-label={`Total, ${periodLabel}`}>
                <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-2)", flexWrap: "wrap" }}>
                  <span class="t-head" data-spend-total="">{costText({ ...total, unrecorded: 0 })}</span>
                  <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>
                    {total.runs} run{total.runs === 1 ? "" : "s"} · {kTokens(total.inputTokens + total.outputTokens)} tokens ({kTokens(total.inputTokens)} in, {kTokens(total.outputTokens)} out)
                  </span>
                </div>
                {total.usd !== undefined && total.unrecorded > 0 && (
                  <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{total.unrecorded} run{total.unrecorded === 1 ? " has" : "s have"} no recorded cost and {total.unrecorded === 1 ? "is" : "are"} not in this sum.</span>
                )}
              </section>
              <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
                <Tabs items={SPEND_GROUPS.map((g) => ({ value: g.value, label: g.label }))} value={group} onChange={setGroup} label="Group the table" />
                <span style={{ flex: 1 }} />
                <Button size="sm" icon="download" onClick={exportCsv} title="Save this table as a CSV file for a spreadsheet">Export CSV</Button>
              </div>
              <Table<SpendRow> label={`Spending ${groupInfo.label.toLowerCase()}, ${periodLabel}`} rows={shown} rowKey={(r) => r.key} chunkSize={0} compact
                columns={[
                  { key: "name", title: groupInfo.column, render: (r) => (group === "day" && /^\d{4}-\d\d-\d\d$/.test(r.name) ? <time dateTime={r.name}>{dayWords(r.name)}</time> : r.name) },
                  { key: "runs", title: "Runs", align: "right", render: (r) => r.runs },
                  { key: "tokens", title: "Tokens", align: "right", render: (r) => <span title={`${r.inputTokens} in, ${r.outputTokens} out`}>{kTokens(r.inputTokens + r.outputTokens)}</span> },
                  { key: "cost", title: "Cost", align: "right", render: (r) => (r.usd === undefined ? <span class="muted">{costText(r)}</span> : costText(r)) },
                ]} />
              {rows.length > shown.length && <div><LinkButton onClick={() => setAll(true)}>Show {rows.length - shown.length} more</LinkButton></div>}
              <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
                <span>Costs are worked out by Mini from each run’s tokens and the model’s price. Your provider’s bill may differ.</span>
                {total.estimated && <span>“About” marks a cost that uses a typical price for the model, because no exact price is set.</span>}
                {cut !== undefined && <span>Mini lists the most recent {cut} runs. Older runs are not counted here.</span>}
                {overview.leftOut > 0 && <span>{overview.leftOut} older runs were left out to keep this page quick.</span>}
              </div>
            </>
          )}
      </div>
    </div>
  );
}
