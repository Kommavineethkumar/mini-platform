// When you focus best (Labs): two small charts under the recent blocks, a sentence that says what they show, and the numbers.
import { mini } from "@mini/sdk";
import { Disclosure, LinkButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { blocksOf, DAYS_BACK, ENOUGH_BLOCKS, ENOUGH_DAYS, inStretch, leader, MOST_BLOCKS, mostlyBetween, patternOf, patternWords, stillNeeded, type Block } from "./bestHours";

/** An hour as the person's clock says it: "9 AM", or "09:00" on a 24-hour one. */
const hourName = (hour: number): string => {
  const twelve = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12;
  return new Date(2024, 0, 1, hour).toLocaleTimeString([], twelve ? { hour: "numeric" } : { hour: "2-digit", minute: "2-digit" });
};
// 1 January 2024 was a Monday.
const dayName = (day: number, style: "long" | "narrow" = "long"): string => new Date(2024, 0, 1 + day).toLocaleDateString([], { weekday: style });

type Bar = { name: string; minutes: number; lead: boolean };

/** One row of thin columns. Only a picture of the numbers below it, so it is left out for a screen reader. */
function Bars(props: { bars: Bar[]; labels: string[]; class: string; say: (minutes: number) => string }) {
  const top = Math.max(...props.bars.map((b) => b.minutes));
  return <div class={`hours-chart ${props.class}`} aria-hidden="true">
    <div class="hours-bars">
      {props.bars.map((b) => <span key={b.name} class="hours-col" title={`${b.name}: ${props.say(Math.round(b.minutes))}`}>
        {b.minutes > 0 && <span class="hours-bar" data-lead={b.lead ? "" : undefined} style={{ height: `${(b.minutes / top) * 100}%` }} />}
      </span>)}
    </div>
    <div class="hours-axis">{props.labels.map((l, i) => <span key={i}>{l}</span>)}</div>
  </div>;
}

function Numbers(props: { caption: string; head: string; bars: Bar[]; say: (minutes: number) => string }) {
  return <table class="hours-table">
    <caption>{props.caption}</caption>
    <thead><tr><th scope="col">{props.head}</th><th scope="col">Focused</th></tr></thead>
    <tbody>{props.bars.filter((b) => Math.round(b.minutes) > 0).map((b) => <tr key={b.name}><th scope="row">{b.name}</th><td>{props.say(Math.round(b.minutes))}</td></tr>)}</tbody>
  </table>;
}

/**
 * `changed` names the recent blocks Focus last read, so the digest is read again only when they differ; `ready` waits for that
 * first read. `say` writes minutes the way the rest of Focus does.
 */
export function BestHours(props: { workspace: string; changed: string; ready: boolean; say: (minutes: number) => string }) {
  const { workspace, changed, ready, say } = props;
  const [blocks, setBlocks] = useState<Block[] | "failed">();
  const turn = useRef(0), had = useRef<string>();
  const load = async () => {
    const mine = ++turn.current;
    const got = await mini.call<unknown>("focus.digest.list.v1", { sinceDays: DAYS_BACK, limit: MOST_BLOCKS, expectedWorkspace: workspace }).then(blocksOf, () => null);
    if (turn.current === mine) setBlocks(got ?? "failed");
  };
  useEffect(() => {
    if (!ready || had.current === changed) return;
    had.current = changed;
    void load();
  }, [ready, changed]);
  useEffect(() => () => { turn.current++; }, []);
  const pattern = useMemo(() => (Array.isArray(blocks) ? patternOf(blocks) : undefined), [blocks]);

  if (!blocks) return null;
  let body: ComponentChildren;
  if (blocks === "failed" || !pattern) {
    body = <p>Your finished blocks could not be read. <LinkButton size="inline" onClick={() => void load()}>Try again</LinkButton></p>;
  } else {
    const need = stillNeeded(blocks);
    if (need) {
      body = <p>This needs {ENOUGH_BLOCKS} finished blocks on {ENOUGH_DAYS} different days. {need.blocks} more to go{need.days ? `, on at least ${need.days} more ${need.days === 1 ? "day" : "days"}` : ""}.</p>;
    } else {
      const stretch = mostlyBetween(pattern.hours), topHour = leader(pattern.hours), topDay = leader(pattern.days);
      const hours = pattern.hours.map((minutes, h): Bar => ({ name: `${hourName(h)} to ${hourName((h + 1) % 24)}`, minutes, lead: stretch ? inStretch(h, stretch) : h === topHour }));
      const days = pattern.days.map((minutes, d): Bar => ({ name: dayName(d), minutes, lead: d === topDay }));
      const since = new Date(Math.min(...blocks.map((b) => b.start))).toLocaleDateString([], { month: "short", day: "numeric" });
      body = <>
        <p class="hours-say">{patternWords(pattern, hourName, dayName)}</p>
        <div class="hours-charts">
          <Bars class="by-hour" bars={hours} labels={[0, 6, 12, 18].map(hourName)} say={say} />
          <Bars class="by-day" bars={days} labels={days.map((_, d) => dayName(d, "narrow"))} say={say} />
        </div>
        <p>From {blocks.length >= MOST_BLOCKS ? `your latest ${blocks.length} finished blocks, since ${since}` : `${blocks.length} finished blocks in the last ${DAYS_BACK} days`}. It goes by when each block started, so one you paused may have run later than shown. It shows when you focused, not how well.</p>
        <Disclosure title="Show the numbers" class="hours-fold">
          <div class="hours-numbers">
            <Numbers caption="By hour of the day" head="Hour" bars={hours} say={say} />
            <Numbers caption="By day of the week" head="Day" bars={days} say={say} />
          </div>
        </Disclosure>
      </>;
    }
  }
  return <section class="recent best-hours" aria-labelledby="best-hours-h">
    <h2 id="best-hours-h">When you focus best</h2>
    {body}
  </section>;
}
