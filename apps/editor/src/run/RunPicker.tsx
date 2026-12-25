/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field, which has the focus */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press beside the list puts it away; Escape does it from the keyboard */
// Run and fix (Labs, `labsRun`): the list to pick a command from. Each row shows the whole line that would run, so nothing out of a
// project's files runs unseen; what is typed can be run as it is. Opening the list reads a few files and runs nothing.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, formatShortcut, Icon, Kbd, useExit, useFocusScope } from "@mini/kit";
import { useGiveBack } from "../keyboard";
import type { Desk } from "./desk";
import { CHANGED_RUN, filterRuns, pickList, type Runnable, sameRun, typedRun } from "./model";
import type { NoTerminal, Run } from "./useRun";

/** How long the list waits for the tests of what changed (../neartests). */
const CHANGED_WAIT_MS = 600;
type Loaded = { list: Runnable[]; here: Runnable | null; last: Runnable | null; none: NoTerminal | null; error?: string };

export function RunPicker({ run, desk, held, onLibrary, changed = async () => [] }: { run: Run; desk: Desk | null; held?: string; onLibrary(): void; /** The tests for the files changed since the last commit. */ changed?(): Promise<Runnable[]> }) {
  const [q, setQ] = useState(""), [i, setI] = useState(0), [got, setGot] = useState<Loaded | null>(null);
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), composing = useRef(false), done = useRef(false);
  const id = useId();
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useExit(root);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (!desk || held) return;
    let up = true;
    void (async () => {
      // The tests for what changed take a look at git and at the tests: they stand near the top when that is quick, else at the end, so
      // that no row moves under the person's hand.
      const mine = changed().catch(() => []);
      const [here, before, offered, none, soon] = await Promise.all([run.at ?? run.here().catch(() => null), desk.before(), desk.project().catch(() => null), run.noTerminal().catch(() => null), Promise.race([mine, new Promise<null>((r) => { setTimeout(r, CHANGED_WAIT_MS, null); })])]);
      // Of what ran for older changes only the last one is still worth a row.
      const all = pickList(offered ?? [], before.filter((r, n) => !n || r.kind !== "test" || r.name !== CHANGED_RUN));
      const list = here ? [here, ...all.filter((r) => !sameRun(r, here))] : all;
      const add = (to: Runnable[], rows: readonly Runnable[], at: number) => { const rest = to.filter((r) => !rows.some((c) => sameRun(c, r))), up = to.slice(0, at).length - rest.slice(0, at).length; return [...rest.slice(0, at - up), ...rows, ...rest.slice(at - up)]; };
      if (up && soon === null) void mine.then((rows) => { if (up && rows.length) setGot((g) => g && { ...g, list: add(g.list, rows, g.list.length) }); });
      if (up) setGot({ list: add(list, soon ?? [], 1), here, last: before[0] ?? null, none, ...(offered ? {} : { error: "This project's files could not be read." }) });
    })();
    return () => { up = false; };
  }, [desk, held]);

  const rows = useMemo(() => {
    const hits = filterRuns(got?.list ?? [], q), own = typedRun(q);
    return own && !hits.some((h) => sameRun(h, own) || (h.command === own.command && !h.folder)) ? [...hits, own] : hits;
  }, [got, q]);
  const none = held ? { line: held, library: true } : got?.none ?? null;
  const at = none ? -1 : Math.min(i, rows.length - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, rows]);
  const pick = (r: Runnable | undefined) => { if (!r || none || done.current || composing.current || input.current?.value !== q) return; done.current = true; run.pick(r); };
  // Typed faster than the list is drawn: Enter counts once the rows are there, and then only for exactly what was typed, since
  // the person has not seen any other row.
  const early = useRef(false);
  useEffect(() => {
    if (!early.current || input.current?.value !== q || (!got && !none)) return;
    early.current = false;
    const line = q.trim().toLowerCase(), first = rows[0];
    if (first && (first.command.toLowerCase() === line || first.name.toLowerCase() === line)) pick(first);
  }, [rows, q]);
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); run.closePicker(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.min(rows.length - 1, at + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, at - 1)); }
    else if (e.key === "Enter" && e.target === input.current) { e.preventDefault(); if (e.repeat) return; if (got && input.current?.value === q) pick(rows[at]); else early.current = true; }
  };

  return <>
    <div class="qo-scrim" onClick={run.closePicker} />
    <div ref={root} class="qo run-pick" role="dialog" aria-label="Run a command" onKeyDown={key}>
      <div class="qo-in"><Icon name="play" size={12} /><input ref={input} role="combobox" aria-expanded={!none} aria-controls={id} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} aria-label="Run a command" placeholder="Pick a command, or type your own" value={q} spellcheck={false} autocomplete="off" autocapitalize="off"
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onInput={(e) => { setQ(e.currentTarget.value); setI(0); early.current = false; }} /></div>
      {none ? <EmptyPanel size="compact" icon="term" title={none.line} action={none.library ? { label: "Open Library", onClick: held ? onLibrary : run.openLibrary } : undefined} /> : (
        <div ref={list} class="qo-list" id={id} role="listbox" aria-label="Commands">
          {rows.map((r, n) => {
            const typed = r.kind === "typed" && r.command === q.trim(), again = !typed && sameRun(r, got?.last), first = !typed && sameRun(r, got?.here);
            return (
              <div key={`${r.folder}\n${r.command}`} class={`res run-res${first || r.count ? " whole" : ""}`} role="option" id={`${id}-${n}`} aria-selected={n === at} title={r.does ? `${r.command}\n${r.does}` : r.command} onMouseMove={() => setI(n)} onClick={() => pick(r)}>
                <span class="n">{typed ? "Run what you typed" : r.name}</span>
                {r.folder && <span class="w">{r.folder}</span>}
                {r.count && <span class="w">{r.count}</span>}
                {(again || (first && !run.at)) && <span class="w last">{first && !run.at ? "At the cursor" : "Last run"}</span>}
                <span class="c">{r.command}{r.does && r.does !== r.command && !r.count && <span class="does">{r.does}</span>}</span>
                {r.count && r.does && <span class="w note">{r.does}</span>}
              </div>
            );
          })}
          {!got && !held && <EmptyPanel size="inline" icon={null} title="Looking at this project…" />}
          {got?.error && <EmptyPanel size="inline" icon={null} title={got.error} />}
          {got && !got.error && !got.list.length && !q.trim() && <EmptyPanel size="inline" icon={null} title="Nothing to run was found here." body="Type a command, such as npm test." />}
        </div>
      )}
      <div class="qo-foot">{!none && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> run in Terminal </>}<Kbd>esc</Kbd> close</div>
    </div>
  </>;
}
