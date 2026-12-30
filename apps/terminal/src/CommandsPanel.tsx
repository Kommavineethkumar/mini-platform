// Labs: Commands in this session. What was run in the pane with the keyboard, newest first: pressing one goes to it in the
// output, its small menu copies it or puts it back at the prompt, and Select turns several into a snippet or a list of steps.
// Everything shown is the in-memory log of this session (cmdLog.ts); nothing here runs a command.
import { Button, Chip, EmptyPanel, Icon, LinkButton, ListRow, MenuItem, Popover } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { byFolder, ending, endingLine, failed, inRunOrder, listed, shortCommand, untoldReason, type CmdEntry } from "./cmdLog";
import { BY_KEY, PathHead, SidePanel, since } from "./SidePanel";

/** A search field is worth its space from this many commands on. */
export const SEARCH_FROM = 9;

export interface CommandsPanelProps {
  /** Oldest first. */
  entries: readonly CmdEntry[];
  /** Why there may be nothing to list: `off` (the setting), `silent` (this shell reports nothing), `ready` (nothing was run yet). */
  shell: "off" | "silent" | "ready";
  over: boolean;
  focus: boolean;
  onGo(e: CmdEntry): void;
  onCopyCommand(e: CmdEntry): void;
  onCopyOutput(e: CmdEntry): void;
  /** Both, as one Markdown code block. */
  onCopyBoth(e: CmdEntry): void;
  /** Never presses Enter. */
  onPutAtPrompt(e: CmdEntry): void;
  /** Labs, Cover secrets on screen: how a command is shown. What is copied is the real one. */
  cover?: ((text: string) => string) | undefined;
  /** Labs, Only the lines that match: read its output through a filter. Absent while that is off. */
  onFilterOutput?(e: CmdEntry): void;
  /** Share it with the workspace. Absent in a personal workspace and for people who may only look. */
  onShare?(e: CmdEntry): void;
  /** Open the snippet form with these commands; false when they were not taken (the person has been told why). */
  onSaveSnippet(commands: string[]): boolean;
  onCopySteps(commands: string[]): void;
  /** Labs, Save a session as a note: the dialog with these ticked. Absent while that is off. */
  onSaveNote?(ns: number[]): void;
  onClose(): void;
}

const EMPTY = {
  off: { title: "Terminal can't see your commands", body: "Shell integration is off. Turn it on in Terminal's settings, then open a new session." },
  silent: { title: "No commands reported yet", body: "This shell has not said where its commands start and end. It works in zsh, bash and fish sessions opened with shell integration on. Try a new session." },
  ready: { title: "No commands yet", body: "Commands you run from now on are listed here." },
};

export function CommandsPanel(p: CommandsPanelProps) {
  const [query, setQuery] = useState("");
  const [failedOnly, setFailedOnly] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<number> | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; n: number } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  // "2 min ago" and a running command's clock move on their own, only while the list is open.
  const [now, setNow] = useState(() => Date.now());
  const running = p.entries.some((e) => e.running);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), running ? 1000 : 20_000); return () => clearInterval(t); }, [running, p.entries.length]);

  // Select and its end turn every row into another control. If the keyboard was on one (or on a button that went), it goes to the row in turn.
  const list = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
  const selecting = ticked !== null, was = useRef(selecting);
  useLayoutEffect(() => {
    if (was.current === selecting) return;
    was.current = selecting;
    const has = document.activeElement;
    if (!has || has === document.body || (list.current?.contains(has) && !has.matches("[data-prow]"))) list.current?.querySelector<HTMLElement>("[data-prow][tabindex='0']")?.focus({ preventScroll: true });
  }, [selecting]);

  const failures = p.entries.filter(failed).length;
  const search = p.entries.length >= SEARCH_FROM || !!query;
  const onlyFailed = failedOnly && failures > 0;
  const rows = listed(p.entries, { failedOnly: onlyFailed, query: search ? query : "" });
  const groups = byFolder(rows, p.entries);
  const chosen = ticked ? inRunOrder(p.entries, ticked) : [];
  const canSelect = p.entries.some((e) => e.command !== null);
  const tabRow = rows.some((e) => e.n === at) ? at : rows[0]?.n;
  const menuEntry = menu ? p.entries.find((e) => e.n === menu.n) : undefined;
  const toggle = (n: number) => { const next = new Set(ticked); if (!next.delete(n)) next.add(n); setTicked(next); };
  const pick = (act: (e: CmdEntry) => void) => () => { setMenu(null); if (menuEntry) act(menuEntry); };

  /** Every command again. The link that was pressed goes, so the keyboard goes to the search field, or to the first row. */
  const showAll = () => {
    setQuery(""); setFailedOnly(false);
    if (field.current) field.current.focus(); else requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("[data-prow][tabindex='0']")?.focus());
  };

  const row = (e: CmdEntry) => {
    const { kind, icon } = ending(e);
    const told = e.command !== null;
    const shown = p.cover && e.command !== null ? { ...e, command: p.cover(e.command) } : e;
    const name = shortCommand(shown);
    const when = e.endedAt ?? e.startedAt;
    const sub = [endingLine(e, now), !e.running && when !== null ? since(when, now) : ""].filter(Boolean).join(" · ");
    const common = {
      title: told ? <code class="cmd">{name}</code> : <span class="untold">{name}</span>, sub,
      tip: `${shown.command ?? untoldReason(e)}${failed(e) ? `\nExit code ${e.exit}` : ""}`,
      "data-prow": "", tabIndex: e.n === tabRow ? 0 : -1, onFocus: () => setAt(e.n),
    };
    if (selecting) return <ListRow key={e.n} {...common} role="checkbox" selected={ticked.has(e.n)} disabled={!told} onClick={() => toggle(e.n)}
      lead={<span class="spanel-tick" data-on={ticked.has(e.n) ? "" : undefined}>{ticked.has(e.n) && <Icon name="check" size={11} />}</span>} />;
    return <ListRow key={e.n} {...common} onClick={() => p.onGo(e)} lead={<span data-kind={kind}><Icon name={icon} size={14} /></span>}
      actions={<button type="button" class="ib mini-ib" data-prow-more="" tabIndex={e.n === tabRow ? 0 : -1} aria-label={`More for ${name}`} title="More" aria-haspopup="menu" aria-expanded={menu?.n === e.n}
        onFocus={() => setAt(e.n)}
        onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); setMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4, n: e.n }); }}><Icon name="more" size={16} /></button>} />;
  };

  return (
    <SidePanel title="Commands" over={p.over} focus={p.focus} onClose={p.onClose}
      note={selecting ? `${chosen.length} selected` : p.entries.length ? (rows.length === p.entries.length ? String(rows.length) : `${rows.length} of ${p.entries.length}`) : undefined}
      onEscape={() => {
        if (query && document.activeElement === field.current) { setQuery(""); return true; }
        if (!selecting) return false;
        setTicked(null);
        return true;
      }}
      actions={canSelect && <Button size="sm" kind="ghost" pressed={selecting} onClick={() => setTicked(selecting ? null : new Set())}>{selecting ? "Stop selecting" : "Select"}</Button>}
      bar={(search || failures > 0) && (
        <div class="spanel-bar">
          {search && <input ref={field} class="inp" type="text" value={query} aria-label="Search commands in this session" placeholder="Search commands" spellcheck={false} autocomplete="off" onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key !== "ArrowDown" || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; const first = list.current?.querySelector<HTMLElement>("[data-prow]"); if (first) { e.preventDefault(); first.focus(BY_KEY); } }} />}
          {failures > 0 && <Chip pressed={onlyFailed} count={failures} onClick={() => setFailedOnly(!onlyFailed)}>Failed only</Chip>}
        </div>
      )}
      footer={selecting && <>
        <Button size="sm" disabled={!chosen.length} onClick={() => { p.onCopySteps(chosen); setTicked(null); }}>Copy as steps</Button>
        {p.onSaveNote && <Button size="sm" disabled={!chosen.length} onClick={() => { p.onSaveNote?.([...ticked]); setTicked(null); }}>Save as a note…</Button>}
        <Button size="sm" kind="primary" disabled={!chosen.length} onClick={() => { if (p.onSaveSnippet(chosen)) setTicked(null); }}>Save as snippet…</Button>
      </>}>
      <div ref={list}>
        {!p.entries.length && <EmptyPanel icon="term" size="compact" title={EMPTY[p.shell].title} body={EMPTY[p.shell].body} />}
        {p.entries.length > 0 && !rows.length && <div class="spanel-none"><span role="status">No commands match.</span> <LinkButton onClick={showAll}>Show all commands</LinkButton></div>}
        {groups.map((g, i) => (
          // Counted from the oldest: a new command must not draw the rows under it anew, or the one with the keyboard loses it.
          <section key={groups.length - i} aria-label={g.folder ?? undefined}>
            {g.folder && <PathHead path={g.folder} />}
            <ul class="spanel-rows">{g.rows.map((e) => <li key={e.n}>{row(e)}</li>)}</ul>
          </section>
        ))}
      </div>
      {menu && menuEntry && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)} label="Command">
          {menuEntry.command !== null && <MenuItem icon="copy" onClick={pick(p.onCopyCommand)}>Copy command</MenuItem>}
          <MenuItem icon="doc" onClick={pick(p.onCopyOutput)}>Copy output</MenuItem>
          {menuEntry.command !== null && <MenuItem icon="code" onClick={pick(p.onCopyBoth)}>Copy command and output</MenuItem>}
          {p.onFilterOutput && <MenuItem icon="filter" onClick={pick(p.onFilterOutput)}>Filter the output…</MenuItem>}
          {menuEntry.command !== null && <MenuItem icon="term" onClick={pick(p.onPutAtPrompt)} sub="It does not run until you press Enter">Put at the prompt</MenuItem>}
          {p.onShare && <MenuItem icon="share" onClick={pick(p.onShare)}>Share…</MenuItem>}
        </Popover>
      )}
    </SidePanel>
  );
}
