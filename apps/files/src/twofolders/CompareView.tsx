// What differs between the two folders, one line for each file with its two sides across from each other, and the plan that makes
// them match: which way each file goes stands in the middle, and is changed there.
import { Button, Checkbox, Chip, EmptyPanel, Icon, IconButton, Segmented, Spinner } from "@mini/kit";
import { useRowHeight, useRowWindow } from "@mini/kit/src/json/rowWindow";
import { useMemo, useRef, useState } from "preact/hooks";
import { fileIcon, fileTone, formatBytes, rowTime } from "../core";
import { useRowMenu } from "../handoff/useRowMenu";
import type { MoreRow } from "../MoreMenu";
import { leafName } from "../pick/usePicks";
import { choicesFor, comparedWords, countStates, extrasOf, FILTER_WORDS, FILTERS, filterItems, goWords, pathOn, planOf, sideWord, startChoice, stepsOf, sumOf, sumWords, WHY_WORDS, type Choice, type Compared, type DiffFilter, type DiffItem, type Direction, type Side, type Step } from "./model";
import { placeName } from "./Pane";

export type Looking = { state: "looking"; before?: Compared } | { state: "no"; why: string; /** Trying again can help. */ again?: true } | { state: "done"; compared: Compared };

const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
/** The names of the two sides. With the same name they are told apart by where they are: "Trip" and "Backup/Trip". */
export const sideNames = (left: string, right: string): Record<Side, string> => placeName(left) === placeName(right) ? { left: left || "Workspace", right: right || "Workspace" } : { left: placeName(left), right: placeName(right) };
const CHOICE_WORDS = (names: Record<Side, string>): Record<Choice, string> => ({ toRight: `Copy to ${names.right}`, toLeft: `Copy to ${names.left}`, leave: "Leave as it is", trash: "Move to Trash" });
const CHOICE_ICON: Record<Choice, string> = { toRight: "right", toLeft: "left", leave: "minus", trash: "trash" };

interface CompareProps { looking: Looking; left: string; right: string; narrow: boolean; busy: boolean; onAgain(): void; onGo(steps: Step[]): void; onOpen(path: string): void; compareTwo?: (a: string, b: string) => void }

export function CompareView(props: CompareProps) {
  const { looking } = props, compared = looking.state === "done" ? looking.compared : looking.state === "looking" ? looking.before : undefined;
  if (looking.state === "no") return <div class="two-compare"><EmptyPanel fill icon={looking.again ? undefined : "columns"} kind={looking.again ? "error" : "empty"} title="These can't be compared" body={looking.why} action={looking.again ? { label: "Try again", onClick: props.onAgain } : undefined} /></div>;
  if (!compared) return <div class="two-compare"><EmptyPanel fill kind="loading" title="Looking through both folders" body="Files of the same size are read to be sure, so large folders take a moment." /></div>;
  // Another pair of folders starts afresh.
  return <Differences key={`${compared.left}\n${compared.right}`} {...props} compared={compared} />;
}

function Differences({ looking, compared, left, right, narrow, busy, onAgain, onGo, onOpen, compareTwo }: CompareProps & { compared: Compared }) {
  const [filter, setFilter] = useState<DiffFilter>("all");
  const [plan, setPlan] = useState<{ way: Direction; extras: boolean; edits: ReadonlyMap<string, Choice> }>();
  const [cursor, setCursor] = useState<string>();
  const box = useRef<HTMLDivElement>(null), probe = useRef<HTMLDivElement>(null);
  const { items } = compared, counts = useMemo(() => countStates(items), [items]);
  const now: DiffFilter = filter === "all" || counts[filter] ? filter : "all";
  const rows = useMemo(() => filterItems(items, now), [items, now]);
  const choices = useMemo(() => plan ? planOf(items, plan.way, plan.extras, plan.edits) : undefined, [items, plan]);
  const steps = useMemo(() => choices ? stepsOf(items, choices, left, right) : [], [items, choices, left, right]);
  const rowH = useRowHeight(probe, narrow ? 76 : 46), view = useRowWindow(box, rows.length, rowH);
  const at = Math.max(0, rows.findIndex((row) => row.path === cursor)), names = sideNames(left, right), words = CHOICE_WORDS(names);
  const full = (side: Side, item: DiffItem) => { const folder = side === "left" ? left : right; return folder ? `${folder}/${pathOn(item, side)}` : pathOn(item, side); };
  const has = (item: DiffItem, side: Side) => item.kind === "file" && !!item[side];
  const menu = useRowMenu({ workspace: undefined, shown: rows, point: setCursor, rows: (item): MoreRow[][] => [
    [...(has(item, "left") ? [{ key: "left", label: item.right ? "Open the left one" : "Open", icon: "file", onSelect: () => onOpen(full("left", item)) }] : []),
      ...(has(item, "right") ? [{ key: "right", label: item.left ? "Open the right one" : "Open", icon: "file", onSelect: () => onOpen(full("right", item)) }] : []),
      ...(compareTwo && has(item, "left") && has(item, "right") && item.state !== "same" ? [{ key: "two", label: "Compare the two files", icon: "columns", onSelect: () => compareTwo(full("left", item), full("right", item)) }] : [])],
    plan ? choicesFor(item).map((choice) => ({ key: choice, label: words[choice], icon: CHOICE_ICON[choice], selected: choices?.get(item.path) === choice, onSelect: () => choose(item, choice) })) : [],
  ] });

  function choose(item: DiffItem, choice: Choice) {
    setCursor(item.path);
    setPlan((was) => {
      if (!was) return was;
      const edits = new Map(was.edits);
      if (startChoice(item, was.way, was.extras) === choice) edits.delete(item.path); else edits.set(item.path, choice);
      return { ...was, edits };
    });
  }
  const point = (to: number) => { const row = rows[Math.max(0, Math.min(rows.length - 1, to))]; if (row) { setCursor(row.path); view.reveal(rows.indexOf(row)); } };
  const onKey = (e: KeyboardEvent) => {
    const row = rows[at];
    if (e.defaultPrevented || e.isComposing || menu.onKey(e, row?.path) || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1, PageDown: at + view.page, PageUp: at - view.page }[e.key];
    if (step !== undefined) { e.preventDefault(); point(step); return; }
    if (!row) return;
    const may = choicesFor(row), wanted: Choice | undefined = !plan ? undefined : e.key === "ArrowRight" ? "toRight" : e.key === "ArrowLeft" ? "toLeft" : e.key === " " ? "leave" : e.key === "Delete" || e.key === "Backspace" ? "trash" : undefined;
    if (wanted) { e.preventDefault(); if (may.includes(wanted)) choose(row, wanted); return; }
    if (e.key === "Enter") { e.preventDefault(); const side: Side = has(row, "left") ? "left" : "right"; if (has(row, side)) onOpen(full(side, row)); }
  };
  const sum = sumOf(steps), extras = plan ? extrasOf(items, plan.way) : 0, extraSide = plan?.way === "toRight" ? names.right : names.left;
  const parts = FILTERS.filter((f) => f !== "all" && counts[f] > 0);

  const cell = (item: DiffItem, side: Side, choice: Choice | undefined) => {
    const file = item[side], path = pathOn(item, side), name = leafName(path), here = !!file || (item.kind === "dir" ? (item.state === "onlyLeft") === (side === "left") : item.why === "kind");
    const comes = choice === (side === "left" ? "toLeft" : "toRight"), goes = choice === "trash" && here;
    if (!here && !comes) return <span class="two-cell none" data-side={side}><i aria-hidden="true" /></span>;
    const word = goes ? "Goes to Trash" : comes ? (here ? "Is replaced" : "New here") : sideWord(item, side), kind = item.why === "kind" && !file ? "dir" : item.kind;
    return <span class={`two-cell${here ? "" : " ghost"}${comes ? " comes" : ""}${goes ? " goes" : ""}`} data-side={side}>
      <span class={`ficon tone-${fileTone({ kind, name })}`} aria-hidden="true"><Icon name={fileIcon({ kind, name })} size={15} /></span>
      <span class="two-text"><span class="two-name" title={path}>{dirOf(path) && <small>{dirOf(path)}</small>}<span class="file-name">{name}</span></span><span class="two-facts"><b data-word={goes ? "goes" : comes ? (here ? "replaced" : "comes") : word}>{word}</b>{file ? [rowTime(file.mtime), formatBytes(file.size)].filter(Boolean).join(", ") : kind === "dir" ? "Folder" : ""}</span></span>
    </span>;
  };
  // Where the two sides stand under each other, right is down.
  const iconOf = (choice: Choice) => !narrow ? CHOICE_ICON[choice] : choice === "toRight" ? "down" : choice === "toLeft" ? "up" : CHOICE_ICON[choice];
  const middle = (item: DiffItem, choice: Choice | undefined) => {
    if (!choice || choicesFor(item).length < 2) return <span class="two-mid" title={item.why && WHY_WORDS[item.why]}><i class="two-mark" data-state={item.state} aria-hidden="true">{item.state === "same" ? "=" : item.why === "kind" ? "!" : <Icon name={item.state === "differs" ? "sliders" : iconOf(item.state === "onlyLeft" || item.state === "newerLeft" ? "toRight" : "toLeft")} size={12} />}</i></span>;
    return <span class="two-mid two-pickway" role="presentation">{choicesFor(item).sort((a, b) => WAY_ORDER.indexOf(a) - WAY_ORDER.indexOf(b)).map((one) =>
      <button key={one} type="button" tabIndex={-1} aria-hidden="true" data-way={one} data-on={choice === one ? "" : undefined} title={words[one]} onClick={() => choose(item, one)}><Icon name={iconOf(one)} size={13} /></button>)}</span>;
  };
  const said = (item: DiffItem, choice: Choice | undefined) => `${item.path}. ${item.state === "same" ? "The same on both sides" : FILTER_WORDS[item.state]}${item.why ? `. ${WHY_WORDS[item.why]}` : ""}${choice ? `. ${words[choice]}` : ""}`;

  return <div class={`two-compare${plan ? " planning" : ""}`}>
    <div class="two-tally" data-mini-region="two-folders/tally" data-mini-region-label="What differs">
      {items.length > 0 && <div class="two-bar" aria-hidden="true">{parts.map((f) => <i key={f} data-state={f} style={{ flexGrow: Math.max(counts[f], items.length * 0.015) }} />)}</div>}
      <div class="two-tally-row">
        <fieldset class="two-filters" aria-label="Show">{counts.all > 0 && parts.length > 1 && <Chip pressed={now === "all"} count={counts.all} onClick={() => setFilter("all")}>{FILTER_WORDS.all}</Chip>}
          {parts.map((f) => <Chip key={f} class="two-chip" pressed={now === f} count={counts[f]} lead={<i class="two-dot" data-state={f} aria-hidden="true" />} onClick={() => setFilter(now === f ? "all" : f)}>{FILTER_WORDS[f]}</Chip>)}</fieldset>
        <span class="toolbar-grow" />
        {looking.state === "looking" ? <Spinner /> : <IconButton icon="refresh" label="Compare again" onClick={onAgain} />}
      </div>
      <span class="sr-only" role="status">{looking.state === "done" ? comparedWords(items, compared.leftOut) : ""}</span>
    </div>
    <div class="two-heads" aria-hidden="true"><span><Icon name="folder" size={14} /><b>{placeName(left)}</b><small>{dirOf(left)}</small><em>Above</em></span><span /><span><Icon name="folder" size={14} /><b>{placeName(right)}</b><small>{dirOf(right)}</small><em>Below</em></span></div>
    <div ref={box} class="two-diffs mini-scroll-fade" role="listbox" aria-label="What differs" tabIndex={0} aria-activedescendant={rows[at] ? `two-diff-${at}` : undefined} onKeyDown={onKey} onContextMenu={menu.onMenu}>
      <div ref={probe} class="two-diff two-probe" aria-hidden="true" />
      {rows.length ? <div class="two-rows" style={{ height: `${view.height}px` }}>{rows.slice(view.from, view.to).map((item, i) => {
        const index = view.from + i, choice = choices?.get(item.path);
        // biome-ignore lint/a11y/useKeyWithClickEvents: the list has the keyboard, and moves between its rows
        return <div key={item.path} id={`two-diff-${index}`} role="option" tabIndex={-1} aria-selected={index === at} aria-label={said(item, choice)} aria-posinset={index + 1} aria-setsize={rows.length} data-flip-key={item.path} data-state={item.state}
          class={`two-diff${index === at ? " at-cursor" : ""}`} style={{ top: `${view.top(index)}px` }} onClick={() => { setCursor(item.path); box.current?.focus({ preventScroll: true }); }}
          onDblClick={(e) => { const side = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-side]")?.dataset.side as Side | undefined : undefined; if (side && has(item, side)) onOpen(full(side, item)); }}>
          {cell(item, "left", choice)}{middle(item, choice)}{cell(item, "right", choice)}
        </div>;
      })}</div> : <EmptyPanel fill size="compact" icon="check" title={items.length ? "Both sides are the same" : "Both folders are empty"} body={items.length ? `${counts.same === 1 ? "1 file" : `${counts.same.toLocaleString("en-US")} files`} on each side, all of them equal.` : undefined}
        action={counts.same > 0 && now === "all" ? { label: "Show them", onClick: () => setFilter("same") } : undefined} />}
    </div>
    {counts.all > 0 && <div class="two-foot" data-mini-region="two-folders/plan" data-mini-region-label="Make them match">
      {plan ? <>
        <div class="two-ways"><Segmented kind="choice" label="Which way to copy" value={plan.way} onChange={(way) => setPlan({ way, extras: false, edits: new Map() })}
          items={[{ value: "both", label: "Both ways" }, { value: "toRight", label: "Left to right" }, { value: "toLeft", label: "Right to left" }]} />
          {extras > 0 && <Checkbox size="sm" checked={plan.extras} onChange={(on) => setPlan({ ...plan, extras: on })} label={`Move ${extras} extra in ${extraSide} to Trash`} />}
          {plan.edits.size > 0 && <Button size="sm" kind="ghost" onClick={() => setPlan({ ...plan, edits: new Map() })}>Reset choices</Button>}</div>
        <div class="two-go"><span role="status">{sumWords(sum)}{counts.all > rows.length && now !== "all" ? " The filter hides some of the plan." : ""}</span>
          <Button onClick={() => setPlan(undefined)}>Cancel</Button><Button kind="primary" disabled={busy || !steps.length} onClick={() => { onGo(steps); setPlan(undefined); }}>{goWords(sum)}</Button></div>
      </> : <div class="two-go"><span>{comparedWords(items, compared.leftOut)}</span><Button kind="primary" disabled={busy || looking.state !== "done"} onClick={() => { setPlan({ way: "both", extras: false, edits: new Map() }); if (now === "same") setFilter("all"); }}>Make them match…</Button></div>}
    </div>}
    {menu.layer}
  </div>;
}
const WAY_ORDER: Choice[] = ["toLeft", "leave", "trash", "toRight"];
