// The start page (Labs): the files of one kind, or all of them, wherever they are kept. Pictures as pictures, the rest as lines, by day
// when the newest stand first.
import type { RefObject } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, LinkButton, Segmented, Spinner } from "@mini/kit";
import { formatBytes, relativeTime } from "../core";
import type { Clock } from "../finder/dates";
import { kindOf, type Kind } from "../finder/model";
import { fold } from "../finder/words";
import type { CountState } from "./count";
import { itemData } from "./Hold";
import { byDay, kindInfo, leafOf, placeWords, plural, sortFacts, type Fact, type FilesBy } from "./model";
import { Peek } from "./Peek";
import { FileLine, Name, type PageHost } from "./StartPage";

const AT_ONCE = 120;
export function KindPage({ host, of, state, clock, heading }: { host: PageHost; of: Kind | "all"; state: CountState; clock: Clock; heading: RefObject<HTMLHeadingElement> }) {
  const [by, setBy] = useState<FilesBy>(of === "all" || of === "picture" ? "date" : "size"), [typed, setTyped] = useState(""), [most, setMost] = useState(AT_ONCE);
  useEffect(() => { void host.count.all(); }, [host.count]);
  const name = of === "all" ? "All files" : kindInfo(of).label, one = state.files;
  // The list grows while the first count runs; `seen` says that it did.
  const mine = useMemo(() => (one ?? []).filter((f) => of === "all" || kindOf(leafOf(f.path)) === of), [one, of, state.whole, state.seen]);
  const words = fold(typed).split(/\s+/).filter(Boolean);
  const fits = useMemo(() => sortFacts(words.length ? mine.filter((f) => { const path = fold(f.path); return words.every((w) => path.includes(w)); }) : mine, by), [mine, typed, by]);
  const shown = fits.slice(0, most), size = mine.reduce((n, f) => n + f.size, 0), looking = !state.whole && !state.failed;
  const line = (f: Fact, day: boolean) => <FileLine key={f.path} path={f.path} fact={f} onOpen={() => host.open(f.path, "file")} end={<><span>{formatBytes(f.size)}</span><span>{day ? new Date(f.mtime).toLocaleTimeString(clock.locale, { hour: "numeric", minute: "2-digit" }) : relativeTime(f.mtime, clock.now)}</span></>} />;
  return <div class="start-in">
    <LinkButton class="start-back" icon="left" onClick={host.back}>Start page</LinkButton>
    <header class="start-top">
      <div><h1 ref={heading} tabIndex={-1} class="mini-home-figure">{name}</h1>
        <p role="status">{looking ? <><Spinner size={11} label="" /> {mine.length ? `${plural(mine.length, "file")} so far` : "Looking through your workspace…"}</> : `${plural(mine.length, "file")}, ${formatBytes(size)}`}</p></div>
      <span class="toolbar-grow" />
      <div class="start-tools">
        {(mine.length > 8 || typed) && <label class="start-filter"><Icon name="search" size={13} /><input value={typed} onInput={(e) => { setTyped(e.currentTarget.value); setMost(AT_ONCE); }} placeholder="Filter by name" aria-label={`Filter ${name.toLowerCase()} by name`} /></label>}
        <Segmented kind="choice" label="Order" value={by} onChange={setBy} items={[{ value: "date", label: "Newest" }, { value: "size", label: "Largest" }, { value: "name", label: "Name" }]} />
      </div>
    </header>
    {shown.length ? of === "picture"
      ? <ul class="start-pictures">{shown.map((f) => <li key={f.path}><button type="button" class="start-file" title={f.path} {...itemData(f.path, "file", f)} onClick={() => host.open(f.path, "file")}><Peek file={f} plain /><span class="start-file-words"><Name path={f.path} /><span>{by === "size" ? formatBytes(f.size) : relativeTime(f.mtime, clock.now)} · {placeWords(f.path)}</span></span></button></li>)}</ul>
      : by === "date" ? <div class="start-card">{byDay(shown, clock).map((day) => <div key={day.key} class="start-day"><h3>{day.label}</h3>{day.files.map((f) => line(f, true))}</div>)}</div>
      : <div class="start-card" data-by={by}>{shown.map((f) => line(f, false))}</div>
      : !looking && <div class="start-card"><EmptyPanel size="compact" kind={state.failed ? "error" : "empty"} icon="search" title={state.failed ? "Files could not look through this workspace" : typed ? "No file fits what you typed" : "None here any more"}
          action={state.failed ? { label: "Try again", icon: "refresh", onClick: () => void host.count.run() } : typed ? { label: "Clear filter", onClick: () => setTyped("") } : undefined} /></div>}
    {fits.length > shown.length && <Button onClick={() => setMost((n) => n + AT_ONCE)}>Show {Math.min(AT_ONCE, fits.length - shown.length).toLocaleString("en-US")} more</Button>}
  </div>;
}
