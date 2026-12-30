// How the space changed (Labs, `labsOverTime`): the counts that were kept, as a line over time and in words; what grew since a day the
// person chooses, by kind, by folder and by file; and a way to clear the record. Everything here is this device's own.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Chip, Icon, IconButton, KindTile, Select, Sheet, Spinner } from "@mini/kit";
import { explain } from "../api";
import { fileIcon } from "../core";
import type { Clock } from "../finder/dates";
import type { Kind } from "../finder/model";
import { clockNow } from "../newhere/useNewHere";
import type { Count } from "../start/count";
import { kindInfo, KIND_TONE, leafOf, placeWords } from "../start/model";
import { Chart, Spark } from "./Chart";
import { clearDays, loadDays, noteDay, onDays } from "./keep";
import { compare, countBefore, DAYS_KEY, dayName, dayWords, doubt, grown, plural, scaleOf, sentence, seriesOf, signed, sizeWords, tickWords, type Day, type Grown } from "./model";
import "./overtime.css";

export interface OverHost { workspace: string | undefined; count: Count; open: (path: string, kind: "dir" | "file") => void; onClose: () => void }
const BACKS = [{ back: 7, label: "A week ago" }, { back: 30, label: "A month ago" }, { back: 91, label: "3 months ago" }] as const;
const FOLDERS = 6, FILES = 8, DAY_MS = 86_400_000;
const agoWords = (at: number, now: number): string => {
  const n = Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(at).setHours(12, 0, 0, 0)) / DAY_MS);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : n < 14 ? `${n} days ago` : n < 61 ? `${Math.round(n / 7)} weeks ago` : `${Math.round(n / 30.4)} months ago`;
};

export function OverSheet({ workspace, count, open, onClose }: OverHost) {
  const [days, setDays] = useState<Day[]>(), [state, setState] = useState(count.state), [clock] = useState<Clock>(clockNow), [failed, setFailed] = useState("");
  const [chosen, setChosen] = useState<string>(), [of, setOf] = useState<Kind | "all">("all"), [numbers, setNumbers] = useState(false);
  const [moreFolders, setMoreFolders] = useState(false), [moreFiles, setMoreFiles] = useState(false), [clearing, setClearing] = useState(false), [cleared, setCleared] = useState(false);
  const keepButton = useRef<HTMLSpanElement>(null), clearButton = useRef<HTMLSpanElement>(null);

  useEffect(() => count.on(() => setState(count.state)), [count]);
  useEffect(() => {
    let live = true, latestRead = 0;
    const read = () => {
      const request = ++latestRead;
      return loadDays(workspace).then((d) => { if (live && request === latestRead) { setDays(d); setFailed(""); } }, (e) => { if (live && request === latestRead) { setDays((had) => had ?? []); setFailed(explain(e)); } });
    };
    const offs = [onDays(() => void read()), mini.on("storage.changed", (e) => { const { key } = (e ?? {}) as { key?: string }; if (key === DAYS_KEY) void read(); })];
    void (async () => {
      const request = ++latestRead;
      const kept = await loadDays(workspace).catch(() => [] as Day[]);
      if (!live) return;
      if (request === latestRead) setDays(kept);
      // A count from before this was switched on may still hold: it is as good as a new one.
      const { counted, files, whole, counting } = count.state;
      if (whole && !counting && counted && files && kept.at(-1)?.day !== dayName(counted.at) && (kept.at(-1)?.at ?? 0) < counted.at) await noteDay(workspace, files, counted.at, counted.partly);
      await count.look();
      await count.all();
    })();
    return () => { live = false; for (const off of offs) off?.(); };
  }, [workspace, count]);
  useEffect(() => { if (clearing) keepButton.current?.querySelector("button")?.focus(); }, [clearing]);

  const all = days ?? [], to = all.at(-1), first = all[0];
  const asked = chosen ? all.find((d) => d.day === chosen) : undefined, from = asked && asked !== to ? asked : to && countBefore(all.slice(0, -1), to.at, 7);
  const since = from ? all.indexOf(from) : 0, many = all.length > 1 && !!to && !!from;
  const c = useMemo(() => many ? compare(from, to) : undefined, [from, to, many]), words = c && sentence(c, clock), unsure = c ? doubt(c, clock) : "";
  // The files of now, but only when they are the ones that were counted last.
  const files = useMemo(() => many && state.whole && state.files && !state.counting ? grown(state.files, from) : undefined, [from, many, state.whole, state.files, state.counting]);
  const points = useMemo(() => seriesOf(all, of), [days, of]);
  const kinds = useMemo(() => (c?.kinds ?? (to ? compare(to, to).kinds : [])).map((k) => ({ ...k, kind: k.name as Kind })).sort((a, b) => b.now - a.now || b.was - a.was), [c, to]);
  const grew = c?.folders.filter((f) => f.by > 0) ?? [], shrank = c?.folders.filter((f) => f.by < 0).reverse() ?? [], most = grew[0]?.by || 1, wide = files?.[0]?.by || 1;
  const quick = BACKS.map((b) => ({ ...b, day: to && all.length > 1 ? countBefore(all.slice(0, -1), to.at, b.back) : undefined })).filter((b, i, list) => b.day && (to as Day).at - b.day.at >= b.back * 0.8 * DAY_MS && list.findIndex((x) => x.day === b.day) === i);
  const near = scaleOf(points.map((p) => p.value)), notes = [
    near.from > 0 && `The scale begins at ${tickWords(near.from, (near.ticks[1] as number) - near.from)}, not at 0, so that a small change can be seen.`,
    points.some((p) => p.partly) && "A ring is a count that did not reach everything, so there was at least that much.",
    all.length < 3 && "Between two counts the line is only a guess.",
  ].filter(Boolean);
  const name = of === "all" ? "Everything" : kindInfo(of).label, choose = (day: string) => { setChosen(day); setMoreFiles(false); setMoreFolders(false); };
  const clear = () => void clearDays(workspace).then(() => { setClearing(false); setCleared(true); setChosen(undefined); setOf("all"); }, (e) => { setClearing(false); setFailed(explain(e)); });

  const fileRow = (g: Grown) => <li key={g.path}><button type="button" class="over-row" title={g.path} onClick={() => open(g.path, "file")}>
    <Icon name={fileIcon({ kind: "file", name: leafOf(g.path) })} size={15} /><span class="over-name"><strong>{leafOf(g.path)}</strong><span>{placeWords(g.path)}{g.mtime ? `, changed ${dayWords(g.mtime, clock)}` : ""}</span></span>
    <span class="over-by"><strong>{g.what === "either" ? "up to " : "+"}{sizeWords(g.by)}</strong><span>{g.what === "new" ? "New" : g.what === "larger" ? "Larger" : "New or larger"}</span></span>
    <span class="over-bar" aria-hidden="true"><i class={g.what === "either" ? "maybe" : ""} style={{ "--share": g.by / wide }} /></span>
  </button></li>;

  const foot = clearing
    ? <div class="over-foot" role="group" aria-label="Clear the record"><span>Clear {plural(all.length, "count")}? Your files stay as they are, but this can’t be undone.</span><span ref={keepButton}><Button size="sm" onClick={() => { setClearing(false); requestAnimationFrame(() => clearButton.current?.querySelector("button")?.focus()); }}>Keep it</Button></span><Button size="sm" kind="danger" onClick={clear}>Clear the record</Button></div>
    : <div class="over-foot"><span>Kept on this device only, one count a day.</span>{all.length > 0 && <span ref={clearButton}><Button size="sm" icon="trash" onClick={() => setClearing(true)}>Clear the record…</Button></span>}</div>;

  return <Sheet title="How the space changed" width={860} onClose={onClose} scrim footer={foot}>
    <div class="over">
      <span class="sr-only" role="status">{cleared && !all.length ? "The record is cleared." : words && !state.counting ? `${words.head}. ${words.more}` : ""}</span>
      {failed && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setFailed("")}>{failed}</Banner>}
      {!state.counting && !!state.failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => void count.run()}>Try again</Button>}>Files could not look through this workspace just now, so nothing was added today.</Banner>}

      {to && <header class="over-head">
        <div class="over-now"><strong>{to.partly ? "At least " : ""}{sizeWords(to.size)}</strong><span>{plural(to.files, "file")}, {to.day === dayName(clock.now) ? "today" : dayWords(to.at, clock)}</span></div>
        {words && <div class="over-said"><p><strong>{words.head}.</strong></p><p>{words.more}</p>{unsure && <p class="over-unsure"><Icon name="warn" size={13} />{unsure}</p>}</div>}
        <span class="over-busy">{state.counting ? <><Spinner size={11} label="" />{state.seen ? `Counting, ${plural(state.seen, "file")} so far` : "Counting…"}</> : <IconButton icon="refresh" size={14} label="Count again" onClick={() => void count.run()} />}</span>
      </header>}

      {days && !to && <div class="over-none">
        <span class="over-none-mark" aria-hidden="true"><Icon name="chart" size={24} /></span>
        {state.counting ? <><h3>Counting for the first time</h3><p>{state.seen ? `${plural(state.seen, "file")} so far.` : "Looking through your files."} What there is today is the start of the line.</p><Spinner /></>
          : <><h3>{cleared ? "The record is cleared" : "Nothing counted yet"}</h3><p>The next count of this workspace begins it again.</p><Button kind="primary" onClick={() => void count.run()}>Count now</Button></>}
      </div>}
      {to && !many && <div class="over-none one">
        <span class="over-none-mark" aria-hidden="true"><Icon name="chart" size={24} /></span>
        <h3>This is the first count</h3>
        <p>What changed shows here from the second day on. Whenever Files counts this workspace anyway, for the start page or What takes up space, that day is added. Nothing runs in the background for it.</p>
      </div>}

      {many && to && from && <>
        <div class="over-since-row" role="group" aria-label="Compare with">
          <span>Compare with</span>
          {quick.map((b) => <Chip key={b.back} pressed={b.day === from} onClick={() => choose((b.day as Day).day)}>{b.label}</Chip>)}
          {first && first !== quick.find((b) => b.day === first)?.day && <Chip pressed={first === from} onClick={() => choose(first.day)}>The first count</Chip>}
          <Select ariaLabel="Day to compare with" value={from.day} options={all.slice(0, -1).reverse().map((d) => ({ value: d.day, label: `${dayWords(d.at, clock)}, ${agoWords(d.at, clock.now)}` }))} onChange={choose} width={210} />
        </div>
        <section class="over-card" aria-label={`${name} over time`}>
          <h3 class="over-h"><span>{of !== "all" && <KindTile icon={kindInfo(of).icon} tone={KIND_TONE[of]} />}{name}</span>
            <span class="over-h-end">{of !== "all" && <Button size="sm" onClick={() => setOf("all")}>Show everything</Button>}<Button size="sm" pressed={numbers} onClick={() => setNumbers((v) => !v)}>Numbers</Button></span></h3>
          <Chart points={points} name={name} tone={of === "all" ? "blue" : KIND_TONE[of]} since={since} clock={clock} onSince={(i) => choose((all[i] as Day).day)} />
          {notes.length > 0 && <p class="over-note">{notes.join(" ")}</p>}
          <div class={numbers ? "over-table" : "sr-only"}><table><caption class="sr-only">{name} at each count</caption><thead><tr><th scope="col">Day</th><th scope="col">Size</th><th scope="col">Files</th><th scope="col">Change</th></tr></thead>
            <tbody>{points.map((p, i) => ({ p, i })).reverse().map(({ p, i }) => <tr key={p.at}><th scope="row">{dayWords(p.at, clock)}</th><td>{p.partly ? "at least " : ""}{sizeWords(p.value)}</td><td>{p.files.toLocaleString("en-US")}</td><td>{i ? signed(p.value - (points[i - 1] as typeof p).value) : ""}</td></tr>)}</tbody></table></div>
        </section>
      </>}

      {kinds.length > 0 && <section aria-label="By kind of file">
        <h3 class="over-h"><span>By kind of file</span></h3>
        <ul class="over-kinds">{kinds.map((k) => { const info = kindInfo(k.kind), on = of === k.kind, inside = <>
          <KindTile icon={info.icon} tone={KIND_TONE[k.kind]} /><span class="over-name"><strong>{info.label}</strong><span>{sizeWords(k.now)}</span></span>
          {many && <><Spark points={seriesOf(all, k.kind)} since={since} /><span class="over-kind-by">{signed(k.by)}</span></>}</>;
          return <li key={k.name}>{many ? <button type="button" class="over-kind mini-tone" data-tone={KIND_TONE[k.kind]} aria-pressed={on} aria-label={`${info.label}, ${sizeWords(k.now)}, ${signed(k.by)}. Show in the chart`} onClick={() => setOf(on ? "all" : k.kind)}>{inside}</button> : <div class="over-kind mini-tone" data-tone={KIND_TONE[k.kind]}>{inside}</div>}</li>; })}</ul>
      </section>}

      {many && from && c && <div class="over-two">
        <section aria-label="Folders that grew">
          <h3 class="over-h"><span>Folders that grew</span></h3>
          {grew.length ? <ul class="over-list">{grew.slice(0, moreFolders ? undefined : FOLDERS).map((f) => <li key={f.name}><button type="button" class="over-row" onClick={() => open(f.name, "dir")}>
            <Icon name="folder" size={15} /><span class="over-name"><strong>{f.name || "In no folder"}</strong><span>{f.files ? `${plural(Math.abs(f.files), "file")} ${f.files > 0 ? "more" : "fewer"}` : "As many files as then"}</span></span>
            <span class="over-by"><strong>{f.rough ? "up to " : "+"}{sizeWords(f.by)}</strong><span>{f.was ? `was ${sizeWords(f.was)}` : f.rough ? "Too small to be kept then" : "New"}</span></span>
            <span class="over-bar" aria-hidden="true"><i class={f.rough ? "maybe" : ""} style={{ "--share": f.by / most }} /></span>
          </button></li>)}</ul> : <p class="over-note">No folder takes more room than on {dayWords(from.at, clock)}.</p>}
          {grew.length > FOLDERS && <Button size="sm" expanded={moreFolders} onClick={() => setMoreFolders((v) => !v)}>{moreFolders ? "Show fewer" : `Show ${grew.length - FOLDERS} more`}</Button>}
          {shrank.length > 0 && <p class="over-note">{plural(shrank.length, "folder")} got smaller, {shrank[0]?.name || "what stands in no folder"} the most, by {sizeWords(-(shrank[0]?.by ?? 0))}.</p>}
        </section>
        <section aria-label="Files behind it">
          <h3 class="over-h"><span>Files behind it</span></h3>
          {!files ? <p class="over-note" role="status">{state.counting ? <><Spinner size={11} label="" /> Looking at the files that are there now…</> : "Count again to see the files."}</p>
            : files.length ? <>
              <ul class="over-list">{files.slice(0, moreFiles ? 40 : FILES).map(fileRow)}</ul>
              {files.length > FILES && <Button size="sm" expanded={moreFiles} onClick={() => setMoreFiles((v) => !v)}>{moreFiles ? "Show fewer" : `Show ${Math.min(40, files.length) - FILES} more`}</Button>}
              {files.some((g) => g.what === "either") && <p class="over-note">“Up to” is an estimate. {from.big.length ? `Only the ${from.big.length} largest files of each day are kept` : "The files of that day are no longer kept"}, so one that changed since may be new, or may have been there and grown a little.</p>}
            </> : <p class="over-note">No file is new or larger since {dayWords(from.at, clock)}, as far as the counts and the dates on disk show.</p>}
        </section>
      </div>}
      {!days && <p class="over-note" role="status"><Spinner size={11} label="" /> Reading what was kept…</p>}
    </div>
  </Sheet>;
}
