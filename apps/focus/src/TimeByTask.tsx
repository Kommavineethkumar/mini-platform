// Where your time went: behind one press under the recent blocks, focused minutes by task or title for this week and last week.
// Read only when it is opened, from the finished blocks Focus keeps on this device.
import { mini } from "@mini/sdk";
import { Disclosure, LinkButton, Segmented } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { saveCsv } from "@mini/bring/save";
import { dayStamp } from "@mini/bring/text";
import { blocksCsv } from "./blocksCsv";
import { copyText } from "@mini/kit/src/copyText";
import { LOG_KEY } from "./blockEnd";
import { countsOf, countWords, pausesSaid, type Pause } from "./pauses";
import { blocksSaid, DAYS_BACK, KEPT_BLOCKS, keptSaid, rowSaid, shownRows, spentOf, weekOf, weekSaid, weekStart, weekText, type Spent } from "./spentTime";
import { readKey } from "./store";

const hourOf = (hour: number): string => new Date(2026, 0, 5, hour).toLocaleTimeString([], { hour: "numeric" });
const dateOf = (ms: number): string => new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

function Line(props: { title: string; said: string; share: number; quiet?: boolean }) {
  return <li class="spent-row">
    <span class="spent-t" title={props.title}>{props.title}</span>
    <span class="spent-m">{props.said}</span>
    <span class="spent-bar" aria-hidden="true"><i class="spent-fill" data-quiet={props.quiet ? "" : undefined} style={{ width: `${Math.round(props.share * 1000) / 10}%` }} /></span>
  </li>;
}

/** `changed` names the recent blocks Focus last read, so the list is read again only when they differ. */
export function TimeByTask(props: { workspace: string | undefined; changed: string; say: (minutes: number) => string; /** What pulled the person away (labs): said for the week, from five pauses up. */ pauses?: readonly Pause[] }) {
  const { workspace, changed, say } = props;
  const [open, setOpen] = useState(false);
  const [which, setWhich] = useState<"this" | "last">("this");
  const [read, setRead] = useState<{ spent: Spent[]; at: number } | "failed">();
  const [said, setSaid] = useState("");
  const turn = useRef(0);
  const load = async () => {
    const mine = ++turn.current;
    const spent = await mini.call<unknown>("focus.digest.list.v1", { sinceDays: DAYS_BACK, limit: KEPT_BLOCKS, expectedWorkspace: workspace }).then(spentOf, () => null);
    if (turn.current === mine) setRead(spent ? { spent, at: Date.now() } : "failed");
  };
  useEffect(() => { if (open) void load(); }, [open, changed, workspace]);
  useEffect(() => () => { turn.current++; }, []);
  useEffect(() => { setSaid(""); }, [which, read]);

  let body = null;
  if (read === "failed") body = <p>Your finished blocks could not be read. <LinkButton size="inline" onClick={() => void load()}>Try again</LinkButton></p>;
  else if (read) {
    const { spent, at } = read, monday = weekStart(at);
    const week = which === "this" ? weekOf(spent, monday, Number.POSITIVE_INFINITY) : weekOf(spent, weekStart(at, 1), monday);
    const sentence = weekSaid(which, spent, at, say), { rows, other } = shownRows(week.rows);
    // Every bar is measured against the longest one, so "Other" never runs past the edge.
    const most = Math.max(1, ...rows.map((r) => r.minutes), other?.minutes ?? 0);
    const paused = (props.pauses ?? []).filter((p) => p.at >= week.from && p.at < (which === "this" ? Number.POSITIVE_INFINITY : monday)), pausedLine = pausesSaid(paused, which, hourOf);
    const pausedCounts = pausedLine ? countsOf(paused).map(countWords).join(" · ") : "";
    const copy = async () => setSaid(await copyText([weekText(week, sentence, say, dateOf), ...(pausedLine ? ["", pausedLine, pausedCounts] : [])].join("\n")) ? "Copied." : "It could not be copied.");
    // Every block Focus still has, read as it is kept: the list an action answers goes back 90 days at most.
    const exportAll = async () => {
      const all = workspace ? await readKey(mini, LOG_KEY, workspace).then((digests) => spentOf({ digests }), () => null) : null;
      setSaid(!all ? "Your finished blocks could not be read." : saveCsv(`Focus blocks ${dayStamp()}.csv`, blocksCsv(all)) ? `Saved ${blocksSaid(all.length)}${all.length >= KEPT_BLOCKS ? ", the latest Focus keeps" : ""}.` : "The file could not be saved.");
    };
    body = <>
      <Segmented kind="choice" label="Which week" value={which} onChange={setWhich} items={[{ value: "this", label: "This week" }, { value: "last", label: "Last week" }]} />
      <p class="spent-say">{sentence}</p>
      {week.since !== undefined && <p>{keptSaid(week.since, dateOf)}</p>}
      {rows.length > 0 && <>
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
        <ul class="spent" role="list" aria-label={which === "this" ? "This week, by task" : "Last week, by task"}>
          {rows.map((r) => <Line key={r.key} title={r.title} said={rowSaid(r, say)} share={r.minutes / most} />)}
          {other && <Line key="other" title={`Other (${other.things} more)`} said={rowSaid(other, say)} share={other.minutes / most} quiet />}
        </ul>
      </>}
      {pausedLine && <div class="away-week"><p class="spent-say">{pausedLine}</p><p class="away-counts">{pausedCounts}</p></div>}
      {(spent.length > 0 || pausedLine) && <p class="spent-out">{(rows.length > 0 || pausedLine) && <LinkButton tone="muted" onClick={() => void copy()}>Copy as text</LinkButton>} {spent.length > 0 && <LinkButton tone="muted" onClick={() => void exportAll()}>Export all blocks as CSV</LinkButton>} <span role="status">{said}</span></p>}
    </>;
  }
  return <Disclosure title="Where your time went" class="spent-fold" open={open} onToggle={setOpen}>{body && <div class="spent-body">{body}</div>}</Disclosure>;
}
