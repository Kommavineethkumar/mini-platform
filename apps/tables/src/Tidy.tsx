// "Tidy up": the panel that looks a table over, fixes what the person presses and takes it back, and the one quiet line beside an
// answer whose groups are most likely one. What is found and what it becomes is ui/tables/src/tidy; a fix is a step of the desk's own
// edits (desk.ts, `tidy`), so Undo, "Not saved" and the safe save know it like anything typed.
import { Button, Empty, ProgressLine, Sheet, useDelayed } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Desk, OpenFile, SheetView } from "./desk";
import type { Mark } from "./edits";
import { apart, fixOf, look, say, size, TidyList, uncounted, type Chosen, type Finding } from "./parts";
import { count } from "./words";

/** What the person said is meant, for as long as the file is open: the ids of parts, and for words the column with the spelling. */
const meant = new WeakMap<OpenFile, Map<number, Set<string>>>();
function leftOf(f: OpenFile): Set<string> {
  let sheets = meant.get(f);
  if (!sheets) { sheets = new Map(); meant.set(f, sheets); }
  let left = sheets.get(f.sheet);
  if (!left) { left = new Set(); sheets.set(f.sheet, left); }
  return left;
}
const spelt = (column: string, from: string): string => `${column}\n\n${from.trim().toLowerCase()}`;
/** Where cells can be read in two ways there is nothing to tick, so the finding itself is left. */
const doubt = (f: Finding): string => `${f.id}\n?`;
/** The findings without what was left as it is. */
export function still(list: readonly Finding[], left: ReadonlySet<string>): Finding[] {
  return list.flatMap((f) => {
    const parts = f.parts.filter((p) => !left.has(p.id)), unclear = left.has(doubt(f)) ? undefined : f.unclear;
    if (!parts.some((p) => !f.ways || p.from !== f.ways[0]?.text) && !(unclear && !f.parts.length)) return [];
    return [parts.length === f.parts.length && unclear === f.unclear ? f : { ...f, parts, unclear }];
  });
}

const MANY = 20_000;
/** `at`: the column to begin with. */
export function TidyPanel({ desk, file, view, at, onRow, onLeft, onClose }: { desk: Desk; file: OpenFile; view: SheetView; at?: number; onRow: (row: number, column: number) => void; /** Something was left as it is, or is looked at again. */ onLeft: () => void; onClose: () => void }) {
  const [found, setFound] = useState<{ sheet: SheetView["shown"]; list: Finding[] } | null>(null), [done, setDone] = useState<{ id: string; words: string; mark: Mark; left: string[] } | null>(null);
  const [open, setOpen] = useState<string | null>(null), [progress, setProgress] = useState(0), [working, setWorking] = useState(false);
  const sheet = view.shown, left = leftOf(file), first = useRef(true), body = useRef<HTMLDivElement>(null), follow = useRef(true);
  useEffect(() => {
    const stop = new AbortController();
    // While someone types in the table it is not looked at for every key.
    const wait = setTimeout(() => {
      look(sheet, { signal: stop.signal, onProgress: (p) => { if (!stop.signal.aborted) setProgress(p); } }).then((list) => {
        if (stop.signal.aborted) return;
        setFound({ sheet, list });
        if (!first.current) return;
        first.current = false;
        const now = still(list, left);
        setOpen((at !== undefined ? now.find((f) => f.column === at && f.what === "spelling") ?? now.find((f) => f.column === at) : undefined)?.id ?? now[0]?.id ?? null);
      }, () => { /* stopped: another look is on its way, or the panel was closed */ });
    }, found ? 120 : 0);
    return () => { clearTimeout(wait); stop.abort(); };
  }, [sheet]);

  const list = useMemo(() => (found ? still(found.list, left) : []), [found, left.size]), stale = found?.sheet !== sheet;
  // The keyboard goes to the finding that opened by itself: at first, and after the one before it is done with. Not away from the table.
  useEffect(() => {
    if (!found || !follow.current) return;
    const box = body.current?.closest<HTMLElement>('[role="dialog"]'), here = document.activeElement, head = box?.querySelector<HTMLElement>('.mini-disc-head[aria-expanded="true"]');
    // What was taken back is on the list again once the table was looked at.
    if (!head && open && stale) return;
    follow.current = false;
    if (here === document.body || box?.contains(here)) (head ?? box?.querySelector("button"))?.focus({ preventScroll: true });
  }, [found, open]);
  const next = (gone: Finding): void => { follow.current = true; const i = list.indexOf(gone); setOpen((list[i + 1] ?? list[i - 1])?.id ?? null); };
  const leave = (f: Finding): void => {
    for (const p of f.parts) { left.add(p.id); if (f.what === "spelling") left.add(spelt(view.shown.columns[p.column]?.name ?? "", p.from)); }
    left.add(doubt(f));
    next(f); onLeft();
  };
  const fix = async (f: Finding, chosen: Chosen): Promise<void> => {
    if (!found || stale || working) return;
    const words = say.done(found.sheet, f, chosen);
    // So many cells take a good part of a second: the press is answered on screen before that begins.
    if (size(f, chosen) > MANY) { setWorking(true); await new Promise((then) => setTimeout(then, 40)); }
    const ok = await desk.tidy(fixOf(f, chosen));
    setWorking(false);
    if (!ok) return;
    // What was unticked was looked at and is meant.
    const kept = f.parts.filter((p) => !chosen.parts.has(p.id)).flatMap((p) => (f.what === "spelling" ? [p.id, spelt(found.sheet.columns[p.column]?.name ?? "", p.from)] : [p.id]));
    for (const id of kept) left.add(id);
    setDone({ id: f.id, words, mark: file.edits.mark(), left: kept });
    setFound((now) => now && { ...now, list: now.list.filter((x) => x.id !== f.id) });
    next(f);
  };
  // Undo here takes back what this line says, and nothing typed after it.
  const back = done && file.edits.is(done.mark) ? done : null, kept = found ? found.list.length - list.length : 0, slow = useDelayed(!found, 400);
  return (
    <Sheet title="Tidy up" sub={found ? (list.length ? `${count(list.length, "thing")} to look at in ${file.name}` : file.name) : "Looking through the table…"} label="Tidy up" width={400} modal={false} onClose={onClose}>
      <div class="tidy-body" ref={body}>
        <div class="tidy-said" role="status">{working ? "Working on it…" : back && <><span>{back.words}</span><Button size="sm" kind="ghost" onClick={() => { follow.current = true; for (const id of back.left) left.delete(id); setDone(null); setOpen(back.id); void desk.undo(); }}>Undo</Button></>}</div>
        {!found ? slow && <ProgressLine value={progress} color="var(--accent)" label="Looking through the table" />
          : list.length ? <TidyList sheet={found.sheet} findings={list} open={open} onOpen={setOpen} onFix={(f, c) => void fix(f, c)} onLeave={leave} onRow={onRow} busy={stale || working || file.checking} />
            : <Empty icon="check" title={kept ? "Nothing else to tidy up" : "This table is tidy"} sub={kept ? `${count(kept, "thing")} ${kept === 1 ? "was" : "were"} left as ${kept === 1 ? "it is" : "they are"}.` : "No clashing spellings, repeated rows or stray spaces were found."}
              action={kept ? <Button size="sm" onClick={() => { left.clear(); onLeft(); setOpen(found.list[0]?.id ?? null); }}>Look at {kept === 1 ? "it" : "them"} again</Button> : undefined} />}
      </div>
    </Sheet>
  );
}

/** One line beside an answer that is wrong for want of tidying: figures it could not count, or "“Travell” is counted apart from “Travel”." Gone once the person said it is meant. */
export function TidyLine({ file, view, onTidy }: { file: OpenFile; view: SheetView; onTidy: (column: number) => void }) {
  const left = leftOf(file), a = view.answer, sheet = view.shown;
  const said = useMemo(() => {
    if (!a) return null;
    const lost = uncounted(sheet, a);
    if (lost && !left.has(`numbers\n${sheet.columns[lost.column]?.name}\n\n?`)) return { column: lost.column, words: say.uncountedWords(sheet, lost) };
    const near = apart(sheet, a, (column, from) => left.has(spelt(column, from)));
    return near && { column: near.column, words: say.apartWords(near) };
  }, [a, left.size]);
  if (!said) return null;
  return <p class="tidy-line"><span>{said.words}</span> <button type="button" onClick={() => onTidy(said.column)}>Tidy up…</button></p>;
}
