// Command insights: how much ran, how it went and when, and the commands worth a second look. One of them opens to its past runs.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, Dialog, EmptyPanel, Icon, OfferLine, Segmented, Select, agoInline } from "@mini/kit";
import { took } from "../cmdStatus";
import { BarChart } from "./charts";
import { CommandDetail, DetailActions } from "./CommandDetail";
import { type Command, type Filter, type Result, FIRST, LATELY, BEFORE_MIN, byCommand, byDay, byHour, failing, folders, grown, isNarrowed, mostUsed, peak, pick, slowest, toSave, totals } from "./model";
import { KEEP_DAYS } from "./record";
import type { InsightsApp } from "./useInsights";
import { PERIODS, RESULTS, failedWords, hourName, hourShort, hourTick, plural, share, spanName, spanTick, tallyWords } from "./words";
import "./insights.css";

type List = "most" | "slow" | "fail" | "grown";
const LISTS: { value: List; label: string }[] = [{ value: "most", label: "Most used" }, { value: "slow", label: "Slowest" }, { value: "fail", label: "Often fail" }, { value: "grown", label: "Got slower" }];
const NOTHING: Record<List, string> = {
  most: "No commands here.",
  slow: "No command here takes a second or more.",
  fail: "No command here fails often.",
  grown: `Nothing here has got slower. A command is compared once it has worked ${LATELY + BEFORE_MIN} times in the same folder.`,
};
const ROWS = 6;

interface Row { key: string; command: string; value: string; more: string; part: number; bad?: boolean }

export function InsightsDialog({ app }: { app: InsightsApp }) {
  const now = Date.now();
  const [f, setF] = useState<Filter>(FIRST);
  const [list, setList] = useState<List>("most");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const change = (p: Partial<Filter>) => { setF((was) => ({ ...was, ...p })); setAll(false); };
  const body = useRef<HTMLDivElement>(null);

  // The keyboard goes with what is on screen: into a command, and back to the row it was opened from.
  const from = useRef<string | null>(null);
  useEffect(() => {
    if (open !== null) { from.current = open; body.current?.querySelector<HTMLElement>("[data-ins-back]")?.focus(); body.current?.scrollIntoView?.({ block: "start" }); return; }
    if (from.current === null) return;
    const rows = [...(body.current?.querySelectorAll<HTMLElement>("[data-ins-row]") ?? [])], row = rows.find((el) => el.dataset.insRow === from.current) ?? rows[0];
    from.current = null;
    row?.focus();
    row?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  useEffect(() => {
    if (open === null) return;
    const back = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !e.repeat) { e.preventDefault(); setOpen(null); } };
    document.addEventListener("keydown", back);
    return () => document.removeEventListener("keydown", back);
  }, [open]);

  // What was pressed to take something out went with it: the way back has the keyboard.
  useEffect(() => { if (app.gone) { from.current = null; body.current?.querySelector<HTMLElement>("[data-ins-said] button")?.focus(); } }, [app.gone, open]);

  const { runs } = app, minute = Math.floor(now / 60_000);
  const seen = useMemo(() => {
    const here = pick(runs, f, now), commands = byCommand(here);
    return { here, commands, sum: totals(here), days: byDay(pick(runs, f, now, "span"), f.period, now), hours: byHour(pick(runs, f, now, "hour")), slower: grown(commands) };
  }, [runs, f, minute]);
  const places = useMemo(() => folders(runs), [runs]);
  const nameOf = (path: string) => places.find((p) => p.path === path)?.name ?? "";
  const offer = useMemo(() => toSave(seen.commands, app.snippets, app.no), [seen, app.snippets, app.no]);

  const openedCommand = open === null ? null : byCommand(runs.filter((r) => r.command === open))[0] ?? null;
  // Taken out while it was open.
  useEffect(() => { if (open !== null && !openedCommand) setOpen(null); }, [open, openedCommand]);

  const said = app.gone && (
    <div class="ins-said" role="status" data-ins-said><span>{app.gone.command === null ? `Cleared ${plural(app.gone.runs.length, "run")}. Command history is a separate list and stays.` : "Removed one command from these insights"}</span>
      <Button size="sm" icon="undo" label={app.gone.command === null ? "Undo clearing the record" : "Undo removing the command"} onClick={() => { app.undo(); body.current?.closest<HTMLElement>("[role=dialog]")?.focus(); }}>Undo</Button></div>
  );

  const rows = ((): Row[] => {
    const about = (c: Command, first: string) => [first, `last ran ${agoInline(c.last, now)}${nameOf(c.folder) ? ` in ${nameOf(c.folder)}` : ""}`].filter(Boolean).join(" · ");
    if (list === "grown") {
      const top = Math.max(1, ...seen.slower.map((g) => g.lately));
      return seen.slower.map((g) => ({ key: `${g.command} ${g.folder}`, command: g.command, value: took(g.lately), more: [`was ${took(g.before)}`, nameOf(g.folder), `${plural(g.runs, "run")} compared`].filter(Boolean).join(" · "), part: g.lately / top }));
    }
    const picked = (list === "most" ? mostUsed : list === "slow" ? slowest : failing)(seen.commands);
    const size = (c: Command) => (list === "most" ? c.count : list === "slow" ? c.usual ?? 0 : c.failed), top = Math.max(1, ...picked.map(size));
    return picked.map((c) => ({
      key: c.command, command: c.command, part: size(c) / top, bad: list === "fail",
      value: list === "most" ? plural(c.count, "time") : list === "slow" ? took(c.usual ?? 0) : `${c.failed} of ${c.ended}`,
      more: list === "most" ? about(c, failedWords(c)) : list === "slow" ? about(c, c.timed === 1 ? "one run" : `usual of ${c.timed} runs`) : about(c, `${share(c.failed, c.ended)} failed`),
    }));
  })();
  const shown = all ? rows : rows.slice(0, ROWS);

  const { sum, days, hours } = seen, busiest = peak(hours), today = f.period === "today", most = peak(days);
  const nothingYet = !runs.length, nothingHere = !nothingYet && !pick(runs, { ...f, span: null, hour: null }, now).length;
  const remember = !app.keeps && !nothingYet;

  return (
    <Dialog class="ins" title="Command insights" sub="What ran in your terminals. It stays on this computer." width={880} onClose={app.close} canEscape={() => open === null}
      footer={openedCommand ? <DetailActions app={app} c={openedCommand} /> : <>
        {!nothingYet && <Button icon="trash" onClick={() => app.drop(null)}>Clear the record</Button>}
        <span class="ins-gap" />
        <Button kind={nothingHere || (nothingYet && !(app.keeps && app.hears)) ? "" : "primary"} onClick={app.close}>Done</Button>
      </>}>
      <div class="ins-body" ref={body}>
        {!openedCommand && said}
        {openedCommand ? <CommandDetail key={openedCommand.command} app={app} c={openedCommand} slower={grown([openedCommand])} nameOf={nameOf} now={now} onBack={() => setOpen(null)} />
          : nothingYet ? (app.state === "loading"
          ? <EmptyPanel kind="loading" title="Reading the record" />
          : <Nothing app={app} />)
          : <>
            <div class="ins-filters">
              <Segmented kind="choice" label="Period" value={f.period} onChange={(period) => change({ period, span: null })} items={PERIODS} />
              <span class="ins-selects">
                {(places.length > 1 || f.folder) && <Select ariaLabel="Folder" width="100%" value={f.folder} onChange={(folder) => change({ folder })} options={[{ value: "", label: "All folders" }, ...places.map((p) => ({ value: p.path, label: p.name }))]} />}
                <Select<Result> ariaLabel="Result" width="100%" value={f.result} onChange={(result) => change({ result })} options={[...RESULTS]} />
              </span>
            </div>
            {remember && <div class="ins-note"><Icon name="info" size={14} /><span>Terminal is not remembering commands, so only this session is counted.</span><Button size="sm" onClick={app.remember}>Remember commands</Button></div>}
            {app.trouble && app.keeps && <div class="ins-note" role="status"><Icon name="danger" size={14} /><span>Mini could not keep this record. What you see lasts until Terminal closes.</span></div>}
            {nothingHere
              ? <EmptyPanel icon="filter" announce title="No commands match" body={isNarrowed(f) ? "Nothing ran in this period with this folder and result." : "Nothing ran in this period."} action={{ label: "Show everything", onClick: () => change({ ...FIRST, period: "90" }) }} />
              : <>
                {(f.span || f.hour !== null) && <div class="ins-only"><span>Only</span>
                  {f.span && <Chip onRemove={() => change({ span: null })} removeLabel="Show every day">{spanName(f.span)}</Chip>}
                  {f.hour !== null && <Chip onRemove={() => change({ hour: null })} removeLabel="Show every hour">{hourName(f.hour)}</Chip>}
                </div>}
                <dl class="ins-facts">
                  <div><dt>Commands run</dt><dd class="num">{sum.count.toLocaleString()}</dd></div>
                  <div><dt>Failed</dt><dd class="num" data-bad={sum.failed ? "" : undefined}>{sum.failed.toLocaleString()}{sum.failed > 0 && <small>{share(sum.failed, sum.count)}</small>}</dd></div>
                  <div><dt>Time spent</dt><dd class="num">{sum.timed ? took(sum.ms) : "Not known"}</dd></div>
                  <div><dt>Busiest hour</dt><dd class="num">{busiest ? hourTick(busiest.hour) : "None"}</dd></div>
                </dl>
                <div class="ins-charts" data-one={today ? "" : undefined}>
                  {!today && <BarChart title={f.period === "90" ? "By week" : "By day"} rest={most ? `Most: ${spanName(most)}` : "None"} ticks={[days[0], days[Math.floor(days.length / 2)], days[days.length - 1]].map((b) => (b ? spanTick(b) : ""))}
                    bars={days.map((b) => ({ key: String(b.from), name: spanName(b), says: tallyWords(b), count: b.count, failed: b.failed, on: f.span?.from === b.from }))}
                    onPress={(i) => { const b = days[i]; if (b) change({ span: f.span?.from === b.from ? null : { from: b.from, to: b.to } }); }} />}
                  <BarChart title="By hour" rest={busiest ? `Most: ${hourName(busiest.hour)}` : "None"} ticks={[0, 6, 12, 18, 23].map(hourShort)}
                    bars={hours.map((b) => ({ key: String(b.hour), name: hourName(b.hour), says: tallyWords(b), count: b.count, failed: b.failed, on: f.hour === b.hour }))}
                    onPress={(i) => change({ hour: f.hour === i ? null : i })} />
                  <p class="ins-key" aria-hidden="true"><span><i class="ins-good" />Did not fail</span><span><i class="ins-bad" />Failed</span></p>
                </div>
                {offer && <OfferLine icon="zap" action="Save as snippet…" onAct={() => app.saveSnippet(offer.command)} onNotNow={() => app.notNow(offer.command)} returnFocus={() => body.current?.querySelector<HTMLElement>("[data-ins-row]") ?? null}>
                  <span class="ins-offer">You ran <code title={offer.command}>{offer.command}</code> {offer.count} times.</span></OfferLine>}
                <section class="ins-list" aria-label="Commands">
                  <Segmented label="Commands to show" kind="choice" value={list} onChange={(v) => { setList(v); setAll(false); }} items={LISTS} />
                  {!rows.length && <EmptyPanel size="compact" icon={list === "most" ? "history" : "check"} announce title={NOTHING[list]} />}
                  {!!rows.length && <ul>{shown.map((r) => (
                    <li key={r.key}><button type="button" class="ins-row" data-ins-row={r.command} title={r.command} onClick={() => setOpen(r.command)}>
                      <span class={r.bad ? "ins-part ins-part-bad" : "ins-part"} style={{ "--ins-w": r.part }} aria-hidden="true" />
                      <code>{r.command}</code><b class="num"><span class="sr-only">, </span>{r.value}</b><small><span class="sr-only">, </span>{r.more}</small><Icon name="right" size={14} />
                    </button></li>
                  ))}</ul>}
                  {rows.length > ROWS && <Button kind="ghost" size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button>}
                </section>
              </>}
            <p class="ins-small">{app.keeps ? `Kept for up to ${KEEP_DAYS} days. ` : ""}Not counted: lines that look like they hold a password or key, lines that start with a space, and the time of commands you stopped and programs you stay in, such as an editor.</p>
          </>}
      </div>
    </Dialog>
  );
}

function Nothing({ app }: { app: InsightsApp }) {
  if (!app.hears) return <EmptyPanel icon="chart" title="Terminal cannot see your commands" body="Shell integration is off, so Terminal is not told when a command ends. Turn it on, then open a new tab." action={{ label: "Turn on shell integration", onClick: app.hear }} />;
  return app.keeps
    ? <EmptyPanel icon="chart" title="Nothing counted yet" body="Run a few commands and come back. You will see which you use most, which fail and which got slower." />
    : <EmptyPanel icon="chart" title="Nothing counted yet" body="Terminal is not remembering commands, so it counts only this session. Run a few, or let it remember them for next time." action={{ label: "Remember commands", onClick: app.remember }} />;
}
