/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the dialog */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press outside closes the panel, as in Quick open; Escape is its key */
// A new name across files: every place as it is and as it will be, in the same list as Replace in every file (../replace/Sheet).
// While it is looked over, Code help's program tries the ticked changes out in its own copies and says what they would break.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, Spinner, useFocusScope } from "@mini/kit";
import { useGiveBack } from "../keyboard";
import { basename } from "../paths";
import { SheetFoot, type SheetGroup, SheetList, SheetSummary, useSheet } from "../replace/Sheet";
import { filesWord } from "../replace/model";
import { placesIn } from "./across";
import { askRenamed } from "./askPlaces";
import { byWords } from "./cards";
import { outsideWords } from "./outside";
import type { Found, Report } from "./trial";
import type { Names, Panel } from "./useNames";

/** Ticks are often changed several at a time: tried out once they rest. */
const TRY_MS = 350;
/** So many of what would break are listed; the rest is counted. */
const LISTED = 4;
type Tried = { state: "off" } | { state: "looking" } | { state: "none" } | { state: "done"; report: Report };
const n = (k: number, one: string, many: string): string => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;

/** What would go wrong, in one line, or null. */
export function wrongWords(r: Report, next: string): string | null {
  const said = [r.errors.length ? `This would cause ${n(r.errors.length, "new error", "new errors")}.` : "", r.mixed.length ? `“${next}” is already a name there: ${n(r.mixed.length, "place", "places")} would mean something else.` : ""].filter(Boolean);
  return said.length ? said.join(" ") : null;
}

export function RenamePanel({ panel, names }: { panel: Extract<Panel, { kind: "rename" }>; names: Names }) {
  const [now, setNow] = useState(panel.live.now);
  useEffect(() => { setNow(panel.live.now()); return panel.live.subscribe(setNow); }, [panel]);
  const { name, next, by, left } = now, exact = !!by && "program" in by, host = names.host();
  const sheet = useSheet(host, now.groups, panel), { busy, ending, ticked } = sheet;
  const root = useRef<HTMLDivElement>(null);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useEffect(() => { sheet.focusMain(); }, []);

  // The places the program named: with one of them left out, the old name stays behind there.
  const sure = now.groups.find((g) => g.id === "sure"), leftOut = (g: SheetGroup | undefined) => (g ? g.files.reduce((sum, f) => sum + f.matches.filter((m) => !sheet.isOn(g, m)).length, 0) : 0);
  const whole = leftOut(sure) === 0, kept = now.groups.reduce((sum, g) => sum + (g.off ? 0 : leftOut(g)), 0);
  const [tried, setTried] = useState<Tried>({ state: exact ? "looking" : "off" }), trial = useRef<{ stop(): Promise<void> } | null>(null);
  const looking = !busy && !ending, ticks = ticked.map((f) => f.matches.map((m) => m.id).join("|")).join("|");
  useEffect(() => {
    if (!exact || !looking) return;
    if (!ticked.length) { setTried({ state: "off" }); return; }
    setTried({ state: "looking" });
    const stop = new AbortController();
    let work: Promise<unknown> = Promise.resolve();
    // The one before gets its texts put back before the next one begins.
    const before = trial.current?.stop();
    const timer = setTimeout(() => {
      work = (before ?? Promise.resolve()).then(() => names.tryNew(now, ticked, whole, stop.signal)).then((report) => { if (!stop.signal.aborted) setTried(report ? { state: "done", report } : { state: "none" }); }, () => { if (!stop.signal.aborted) setTried({ state: "none" }); });
    }, TRY_MS);
    trial.current = { stop: async () => { clearTimeout(timer); stop.abort(); await before; await work; } };
    return () => { void trial.current?.stop(); };
  }, [exact, looking, ticks]);

  const done = useRef({ ticked, still: ticked });
  const run = async () => {
    const still = now.groups.filter((g) => g.id === "words").flatMap((g) => g.files.map((f) => ({ ...f, matches: f.matches.filter((m) => !sheet.isOn(g, m)) }))).filter((f) => f.matches.length);
    done.current = { ticked, still };
    await trial.current?.stop();
    sheet.run(next, { renamed: true });
  };
  const ask = () => {
    const good = new Set(ending?.files.filter((o) => o.state === "done" || o.state === "unsaved").map((o) => o.path));
    names.ask(askRenamed(name, next, done.current.ticked.filter((f) => good.has(f.path)), done.current.still));
  };
  const close = () => { if (!host.state().busy) names.close(); };
  const again = () => { names.close(); void names.rename(next); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") { e.preventDefault(); if (e.repeat) return; if (host.state().busy) host.stop(); else close(); }
    // Enter that is still held from the field for the name is no press of the button.
    else if (e.key === "Enter" && e.repeat) e.preventDefault();
  };
  const go = (f: Found) => names.goTo({ path: f.path, line: f.line, col: f.col });

  const wrong = tried.state === "done" ? wrongWords(tried.report, next) : null, bad = tried.state === "done" ? [...tried.report.errors, ...tried.report.mixed] : [];
  // What is said to change is what is ticked at first; the comments and look-alikes under it count once they are.
  const own = useMemo(() => now.groups.filter((g) => !g.off).flatMap((g) => g.files), [now.groups]), places = placesIn(own), beside = own.length - (sure?.files.length ?? 0);
  const from = beside ? `${byWords(by)}, except in ${filesWord(beside)}` : byWords(by);
  const summary = `${n(places, "place", "places")} in ${filesWord(own.length)}${sheet.n !== places ? `, ${sheet.n.toLocaleString("en-US")} ticked` : ""}. ${from}${/[.…]$/.test(from) ? "" : "."}`;
  const outside = left.map((p) => { const { whose, file } = outsideWords(p); return p.startsWith("/") ? `${file}${whose ? ` in ${whose}` : ""}` : p; });
  return (
    <>
      <div class="qo-scrim" onClick={close} />
      <div ref={root} class="qo fif rename" role="dialog" aria-label={`Rename ${name} to ${next}`} onKeyDown={key}>
        <div class="qo-in">
          <Icon name="edit" size={14} />
          <h2 class="names-title">Rename <b>{name}</b> to <b>{next}</b></h2>
          <span class="grow" />
          {looking && <Button size="sm" kind="ghost" onClick={again}>Another name</Button>}
        </div>
        <SheetSummary sheet={sheet} all={false} doing="Renaming">{summary}</SheetSummary>
        {looking && exact && tried.state !== "off" && (
          <div class="ren-tried" data-bad={wrong ? "" : undefined} role="status" aria-live="polite">
            <p>{tried.state === "looking" ? <><Spinner size={12} color="var(--muted)" />Checking for new errors…</>
              : wrong ? <><Icon name="warn" size={13} />{wrong}</>
              : tried.state === "done" && !tried.report.part ? <><Icon name="check" size={13} />{!kept ? "No new errors." : `No new errors found, but ${n(kept, "place keeps", "places keep")} the old name.`}</>
              : tried.state === "done" ? <><Icon name="check" size={13} />Every place still means the same. New errors could not be checked for.</>
              : <><Icon name="info" size={13} />New errors could not be checked for.</>}</p>
            {bad.length > 0 && <ul>
              {bad.slice(0, LISTED).map((f) => <li key={`${f.path}:${f.line}:${f.col}:${f.words}`}><button type="button" title={`${f.path}, line ${f.line}`} onClick={() => go(f)}><b>{basename(f.path)}</b> <span class="num">line {f.line.toLocaleString()}</span></button> {f.words}</li>)}
              {bad.length > LISTED && <li>{n(bad.length - LISTED, "more place", "more places")}</li>}
            </ul>}
          </div>
        )}
        {looking && !exact && kept > 0 && <div class="ren-tried"><p>{n(kept, "place keeps", "places keep")} the old name.</p></div>}
        {looking && outside.length > 0 && <div class="ren-tried" data-bad=""><p title={left.join("\n")}><Icon name="warn" size={13} />{`${outside.length === 1 ? "One file" : n(outside.length, "file", "files")} would have to change too and can’t be from here: ${outside.slice(0, 2).join(", ")}${outside.length > 2 ? ` and ${outside.length - 2} more` : ""}.`}</p></div>}
        <SheetList sheet={sheet} next={next} doing="Renaming" label="What will be renamed" onPick={(t) => names.goTo({ path: t.path, line: t.line ?? 1, col: t.column ?? 1 })} />
        {looking && (now.looking || now.cut) && <div class="ren-more" role="status">{now.looking ? <><Spinner size={12} color="var(--muted)" />Looking for the old name in the rest of the folder…</> : "The old name is written in more places than are listed here."}</div>}
        <SheetFoot sheet={sheet} label={sheet.n ? `Rename ${sheet.n.toLocaleString("en-US")} in ${filesWord(ticked.length)}` : "Rename"} primary={!wrong} onRun={() => void run()} onClose={close}
          hint={ending?.canUndo ? "Undo stays under More until the next rename." : undefined}
          after={ending && !ending.undo && ending.canUndo && <Button icon="agent" title="Hand the Agent this list, to update what still says the old name. Nothing is sent until you do." onClick={ask}>Ask the Agent</Button>} />
      </div>
    </>
  );
}
