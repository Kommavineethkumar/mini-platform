import { Segmented } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { categoryName, type Row, type Weekly } from "./core";
import { bestTimeOfDay, categoryShares, lastWeekCount, streakDays, streakLabel, vsLastWeekLabel, weekSummaryText } from "./patternsMath";
import "./patterns-compare.css";
import "./patterns.css";
import { Shares, useShares } from "./projects/Shares";
import { PlainSentences } from "./PlainSentences";
import { sentenceRows, type Sentence } from "./sentences";
import { NARROW_MAX_PX, NARROW_QUERY, readWordsView, saveWordsView, WORDS_VIEWS, wordsLayout, type WordsView } from "./wordsView";

/** Whether the pane is narrow (Capital's frame is the pane, so its viewport is the pane's width); followed live. */
function useNarrow(): boolean {
  const now = () => {
    if (typeof window === "undefined") return false;
    try { if (typeof window.matchMedia === "function") return window.matchMedia(NARROW_QUERY).matches; } catch { /* fall back to the width */ }
    return window.innerWidth <= NARROW_MAX_PX;
  };
  const [narrow, setNarrow] = useState(now);
  useEffect(() => {
    const on = () => setNarrow(now());
    on();
    let mql: MediaQueryList | null = null;
    try { mql = typeof window.matchMedia === "function" ? window.matchMedia(NARROW_QUERY) : null; } catch { mql = null; }
    mql?.addEventListener?.("change", on);
    window.addEventListener("resize", on);
    return () => { mql?.removeEventListener?.("change", on); window.removeEventListener("resize", on); };
  }, []);
  return narrow;
}

export function PatternsView({weekly, sentences, hours, onToday, onReview, onMonths, quiet, filter, byProject}: {/** Open the month and the year. */ onMonths?: () => void; /** Which project the page is about. */ filter?: preact.ComponentChildren; /** Say where the hours went by project. */ byProject?: boolean; /** Open the week review. */ onReview?: () => void; weekly: Weekly; /** Something else on the page has the main button. */ quiet?: boolean; sentences?: Sentence[] | null; hours?: Row[]; /** Go to Today, where hours are planned and closed. */ onToday?: () => void}) {
  // This week against the 7 days before it, read from every hour the App holds (absent: no comparison shown).
  const prev = hours && weekly.days.length ? lastWeekCount(hours, weekly.days[0].date) : null;
  const projectLines = useShares(hours ?? [], byProject ? weekly.days[0]?.date ?? "" : "");
  const best = bestTimeOfDay(weekly.timeBands);
  const shares = categoryShares(weekly.categoryCounts);
  const streak = streakDays(weekly.days);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copySummary = () => {
    const text = weekSummaryText({ count: weekly.count, prev, shares, streak, seen: weekly.days.length });
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    }, () => {});
  };
  const copyButton = <>{onMonths && <button type="button" class="pt-copy" onClick={onMonths}>Months and year</button>}{onReview && <button type="button" class="pt-copy" onClick={onReview}>Review the week</button>}<button type="button" class="pt-copy" onClick={copySummary}>{copied ? "Copied" : "Copy week summary"}</button><span class="sr-only" role="status">{copied ? "Week summary copied." : ""}</span></>;
  const dayMax = Math.max(1, ...weekly.days.map((d) => d.hours));
  // Capital in plain sentences: the rows lit by a pressed number (one) or a selected sentence (all it was built from).
  const [lit, setLit] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  // The Sentences / Numbers switch (remembered on this device) and the narrow pane, where the numbers fold away.
  const [view, setViewState] = useState<WordsView>(() => readWordsView());
  const narrow = useNarrow();
  const [unfolded, setUnfolded] = useState(false);
  const words = !!sentences;
  const layout = words ? wordsLayout(view, narrow) : { sentences: false, numbers: "shown" as const, rowsReachable: true };
  const root = useRef<HTMLElement>(null);
  const setView = (v: WordsView) => { setViewState(v); saveWordsView(v); };
  const show = (refs: string[]) => { setLit(refs); if (refs.length && layout.numbers === "folded") setUnfolded(true); };
  const onShow = (r: string | null) => { setSelected(null); show(r ? [r] : []); };
  const onSelect = (id: string | null) => {
    const s = id ? sentences?.find((x) => x.id === id) : undefined;
    setSelected(s ? s.id : null);
    show(s ? sentenceRows(s).map((r) => r.ref) : []);
  };
  // Row highlights belong to the Lab, not the ordinary numbers view or the saved Show choice.
  useEffect(() => {
    if (!words) {
      setLit([]);
      setSelected(null);
    }
  }, [words]);
  useEffect(() => {
    if (!words || !lit.length) return;
    const el = [...(root.current?.querySelectorAll<HTMLElement>("[data-ref]") ?? [])].find((e) => e.dataset.ref === lit[0]);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [words, lit, unfolded]);
  const on = (r: string) => words && lit.includes(r);
  const ref = (r: string) => ({ "data-ref": r, class: on(r) ? "cw-lit" : undefined });
  // A zero chip repeats nothing worth reading; no sentence rests on one (sentences.ts adds a mode or band only above 0).
  const split = (label: string, value: number, r: string) => value === 0 ? null : <li {...ref(r)}>{label} <b>{value}</b></li>;
  const { human, agent, oversight } = weekly.modes;
  const { morning, afternoon, evening } = weekly.timeBands;
  const unused = shares.filter(s => s.hours === 0);
  const kpi = (r: string) => `kpi${on(r) ? " cw-lit" : ""}`;
  const of = (n: string) => <span class="pt-of"> {n}</span>;
  // Nothing closed: one line on how this page fills, not a page of zeros. The sentences (Labs) rest on the numbers, so they keep them.
  const nothing = weekly.count === 0 && !words;
  const numbers = nothing ? <div class="pt-empty">
    <p>No hours closed in the last 7 days.{prev ? ` In the 7 days before, ${prev} ${prev === 1 ? "was" : "were"}.` : ""}</p>
    <p class="quiet">When an hour is over, close it out on Today. This page then shows where your time went and what it was worth.</p>
    {onToday && <button type="button" class={quiet ? undefined : "primary"} onClick={onToday}>Go to Today</button>}
  </div> : <>
    {weekly.recommendation && <p>{weekly.recommendation}</p>}
    <dl class="kpis" aria-label="This week">
      <div class={kpi("closed")} data-ref="closed"><dt class="kpi-l">Closed hours</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.count}</dd>{prev !== null && <dd class={`pt-vs${weekly.count > prev ? " pt-up" : weekly.count < prev ? " pt-down" : ""}`}>{vsLastWeekLabel(weekly.count, prev)}</dd>}</div>
      <div class="kpi"><dt class="kpi-l">Average value</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.averageValue != null ? <>{weekly.averageValue.toFixed(1)}{of("of 5")}</> : <><span aria-hidden="true">—</span><span class="sr-only">No value yet</span></>}</dd></div>
      <div class={kpi("outputs")} data-ref="outputs"><dt class="kpi-l">With an output</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.outputCount}{weekly.count > 0 && of(`of ${weekly.count}`)}</dd></div>
      <div class={kpi("interruptions")} data-ref="interruptions"><dt class="kpi-l">Interruptions</dt><dd class="kpi-v" style={{ margin: 0 }}>{weekly.interruptions}</dd></div>
      {best && <div class="kpi pt-best"><dt class="kpi-l">Busiest time</dt><dd class="kpi-v" style={{ margin: 0 }}>{best}</dd></div>}
      {streak > 0 && <div class="kpi pt-streak"><dt class="kpi-l">Days in a row</dt><dd class="kpi-v" style={{ margin: 0 }}>{streakLabel(streak, weekly.days.length)}</dd></div>}
    </dl>
    {weekly.days.some((d) => d.hours > 0) && <ol class="pt-strip" aria-label="Closed hours, last 7 days">
      {weekly.days.map((d, i) => {
        const at = new Date(`${d.date}T00:00:00Z`);
        const long = at.toLocaleDateString(undefined, { weekday: "long", timeZone: "UTC" });
        const short = at.toLocaleDateString(undefined, { weekday: "narrow", timeZone: "UTC" });
        const today = i === weekly.days.length - 1;
        return <li key={d.date} class={`${d.hours ? "" : "pt-none"}${today ? " pt-today" : ""}`.trim() || undefined}>
          <span class="pt-col" aria-hidden="true"><span style={{ height: `${d.hours ? Math.max(12, Math.round((d.hours / dayMax) * 100)) : 0}%` }} /></span>
          <span class="pt-day" aria-hidden="true">{short}</span>
          <span class="sr-only">{`${today ? "Today" : long}: ${d.hours} closed ${d.hours === 1 ? "hour" : "hours"}`}</span>
        </li>;
      })}
    </ol>}
    {weekly.days.some((d) => d.hours > 0) && <>
    <h3>Hours you gave a value of 4 or 5</h3>
    <ul class="leverage" aria-label="Closed hours per day, and how many had a value of 4 or 5">
      {weekly.days.filter((d) => d.hours > 0 || words).map((d) => {
        const name = new Date(`${d.date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
        return <li key={d.date} {...ref(`day:${d.date}`)}><span>{name}</span><progress max={Math.max(1, d.hours)} value={d.leverage} aria-label={`${name}, hours worth 4 or 5`} aria-valuetext={`${d.leverage} of ${d.hours} closed ${d.hours === 1 ? "hour" : "hours"}`} /><span class="cat-n">{d.hours > 0 ? `${d.leverage} of ${d.hours}` : "None"}</span></li>;
      })}
    </ul>
    </>}
    {shares.length > 0 && <>
    <h3>Categories</h3>
    <ul class="pt-cats" aria-label="Closed hours by category">
      {shares.filter(s => s.hours > 0).map(({ name, hours, share }) => <li key={name} data-ref={`cat:${name}`} class={`cat${on(`cat:${name}`) ? " cw-lit" : ""}`}>
        <span>{categoryName(name)}</span>
        <span class="pt-cat-nums"><span class="cat-n">{hours}</span><span class="pt-unit"> h</span><span class="pt-share">{share}%</span></span>
        <span class="pt-bar" aria-hidden="true"><span style={{ width: `${hours ? Math.max(share, 2) : 0}%` }} /></span>
      </li>)}
    </ul>
    {unused.length > 0 && <p class="pt-rest">No closed hours in {unused.map(s => categoryName(s.name)).join(", ")}.</p>}
    </>}
    <Shares lines={projectLines}/>
    {human + agent + oversight > 0 && <>
    <h3>Who did it</h3>
    <ul class="splits">{split("Me", human, "mode:human")}{split("Agent", agent, "mode:agent")}{split("Agent, and I checked it", oversight, "mode:oversight")}</ul>
    </>}
    {morning + afternoon + evening > 0 && <>
    <h3>Time of day</h3>
    <ul class="splits">{split("Morning", morning, "band:morning")}{split("Afternoon", afternoon, "band:afternoon")}{split("Evening", evening, "band:evening")}</ul>
    </>}
  </>;
  return <section class={`patterns${words && narrow ? " cw-narrow" : ""}`} ref={root}>
    {words
      ? <div class="cw-top"><h2>7-day patterns</h2><div class="cw-view">{copyButton}<Segmented<WordsView> kind="choice" label="Show" items={WORDS_VIEWS} value={view} onChange={setView} /></div></div>
      : <div class="cw-top"><h2>7-day patterns</h2>{nothing ? onMonths && hours?.some((h) => h.status === "completed") && <div class="pt-acts"><button type="button" class="pt-copy" onClick={onMonths}>Months and year</button></div> : <div class="pt-acts">{copyButton}</div>}</div>}
    {filter}
    {words && sentences && layout.sentences && <PlainSentences sentences={sentences} onShow={onShow}
      selected={selected} onSelect={layout.rowsReachable ? onSelect : undefined} />}
    {layout.numbers === "shown" && numbers}
    {layout.numbers === "folded" && <details class="cw-fold" open={unfolded}
      onToggle={(e) => setUnfolded((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{unfolded ? "Hide the numbers" : "Show the numbers"}</summary>
      {numbers}
    </details>}
  </section>;
}
