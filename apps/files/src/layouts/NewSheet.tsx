// Folder layouts (Labs): "New from a layout…". First the layouts, each with a small picture of its tree; then the words for its blanks
// beside the exact tree that will be made, with what is there already.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Chip, Disclosure, Field, Segmented, Sheet, Spinner } from "@mini/kit";
import { explain } from "../api";
import { MoreMenu } from "../MoreMenu";
import type { Blank } from "./blanks";
import { offerDates, type Day } from "./dates";
import { listedOnce } from "./disk";
import { EXAMPLES } from "./examples";
import { amountOf, blanksInNames, fold, lookHere, MOST, nameProblem, rowsOf, toMake, type Goal, type Here, type Layout } from "./model";
import { deleteLayout, loadBodies, loadLayouts, renameLayout, saveLayout, type Stored } from "./store";
import { aboutLayout, blankNames, PlanTree, TreePicture } from "./Tree";
import "./layouts.css";

export interface Order { layout: Layout; values: Record<string, string>; goal: Goal; leftOut: ReadonlySet<string> }
const today = (): Day => { const now = new Date(); return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }; };
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function NewSheet({ folder, workspace, onMake, onChange, onClose }: {
  folder: string; workspace: string | undefined;
  /** Start making it. Answers why it could not start, in words, or nothing. */
  onMake: (order: Order) => string | undefined;
  /** Look at the folder it was kept from again. Answers why that cannot be done, or nothing. */
  onChange: (layout: Layout) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const [stored, setStored] = useState<Stored[]>(), [failed, setFailed] = useState(""), [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<Layout>();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<Stored>; wrong?: boolean }>();
  const cards = useRef<HTMLDivElement>(null), back = useRef<string>();
  useEffect(() => {
    let live = true;
    setFailed("");
    loadLayouts(workspace).then((all) => { if (live) setStored(all); }, (e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [workspace, attempt]);
  useEffect(() => { if (renaming?.id) { const field = cards.current?.querySelector<HTMLInputElement>(".lay-rename input"); field?.focus(); field?.select(); } }, [renaming?.id]);
  // Back from a layout, the keyboard is on the card it came from.
  useEffect(() => { if (!chosen && back.current) { cards.current?.querySelector<HTMLElement>(`[data-layout="${back.current}"]`)?.focus(); back.current = undefined; } }, [chosen]);

  if (chosen) return <FillSheet layout={chosen} folder={folder} workspace={workspace} onMake={onMake} onClose={onClose} onBack={() => { back.current = chosen.id; setChosen(undefined); }} />;

  const act = async (work: () => Promise<void>) => { setSaid(undefined); try { await work(); } catch (e) { setSaid({ text: explain(e), wrong: true }); } };
  const put = (next: Stored) => setStored((all) => [next, ...(all ?? []).filter((one) => one.layout.id !== next.layout.id)].sort((a, b) => b.layout.at - a.layout.at));
  const remove = (one: Stored) => act(async () => {
    const undo = await deleteLayout(one, workspace);
    setStored((all) => all?.filter((other) => other.layout.id !== one.layout.id));
    setSaid({ text: `Deleted the layout “${one.layout.name}”. Folders made with it stay.`, undo });
  });
  const rename = (one: Stored, to: string) => act(async () => { const name = to.trim().slice(0, MOST.name); setRenaming(undefined); if (name && name !== one.layout.name) put(await renameLayout(one, name, workspace)); });
  const keepExample = (layout: Layout) => act(async () => {
    const made: Layout = { ...layout, id: crypto.randomUUID(), at: Date.now() };
    put(await saveLayout(made, await loadBodies(layout, workspace), workspace));
    setSaid({ text: `“${layout.name}” is one of your layouts now. To change it, make a folder with it, arrange that folder, and keep its layout again.` });
  });
  const card = (layout: Layout, one?: Stored) => <li key={layout.id} class="lay-card">
    {one && renaming?.id === layout.id ? <form class="lay-rename" onSubmit={(e) => { e.preventDefault(); void rename(one, renaming.name); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setRenaming(undefined); } }}>
      <TreePicture layout={layout} /><Field label="Name of the layout" value={renaming.name} onInput={(name) => setRenaming({ id: layout.id, name })} />
      <span><Button size="sm" kind="primary" type="submit" disabled={!renaming.name.trim()}>Rename</Button><Button size="sm" onClick={() => setRenaming(undefined)}>Cancel</Button></span>
    </form> : <>
      <button type="button" class="lay-pick" data-layout={layout.id} onClick={() => setChosen(layout)}><TreePicture layout={layout} /><strong dir="auto">{layout.name}</strong><span class="lay-about">{aboutLayout(layout)}</span></button>
      <MoreMenu label={`More for ${layout.name}`} menuLabel={layout.name} width={232} groups={[one ? [
        { key: "rename", label: "Rename", icon: "edit", onSelect: () => setRenaming({ id: layout.id, name: layout.name }) },
        { key: "change", label: "Change it from its folder…", icon: "folder", onSelect: () => void act(async () => { const why = await onChange(layout); if (why) setSaid({ text: why, wrong: true }); }) },
        { key: "delete", label: "Delete layout", icon: "trash", onSelect: () => void remove(one) },
      ] : [{ key: "keep", label: "Keep as one of mine", icon: "bookmark", onSelect: () => void keepExample(layout) }]]} />
    </>}
  </li>;
  const examples = <ul class="lay-cards">{EXAMPLES.map((layout) => card(layout))}</ul>;
  return <Sheet title="New from a layout" sub={folder ? `Made in “${leaf(folder)}”.` : "Made in the workspace folder."} width={720} scrim onClose={onClose}>
    {said && <Banner tone={said.wrong ? "warn" : "info"} role={said.wrong ? "alert" : "status"} dismissLabel="Dismiss message" onDismiss={() => setSaid(undefined)}
      action={said.undo ? <Button size="sm" onClick={() => { const { undo } = said; if (undo) void act(async () => { put(await undo()); }); }}>Undo</Button> : undefined}>{said.text}</Banner>}
    {failed ? <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>
      : !stored ? <p class="lay-wait" role="status"><Spinner /> Opening your layouts…</p>
      : <div ref={cards} class="lay-choose">
        {stored.length > 0 && <ul class="lay-cards">{stored.map((one) => card(one.layout, one))}</ul>}
        {stored.length ? <Disclosure title="Examples">{examples}</Disclosure> : <><section aria-label="Examples"><h3>Examples to start with</h3>{examples}</section>
          <p class="lay-hint">To make your own, open a folder that is set up the way you like and choose “Keep this layout…” in its More menu.</p></>}
      </div>}
  </Sheet>;
}

/** The words for a blank that a name cannot hold, said at its field. */
const valueWrong = (value: string): string => { const why = value.trim() ? nameProblem(`${value.trim()}x`) : undefined; return why ?? ""; };

function FillSheet({ layout, folder, workspace, onMake, onBack, onClose }: { layout: Layout; folder: string; workspace: string | undefined; onMake: (order: Order) => string | undefined; onBack: () => void; onClose: () => void }) {
  const offers = useMemo(() => new Map(layout.blanks.flatMap((blank) => blank.form ? [[blank.id, offerDates({ form: blank.form, lang: blank.lang }, today())] as const] : [])), [layout]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(layout.blanks.map((blank) => [blank.id, offers.get(blank.id)?.[0] ?? ""])));
  const [where, setWhere] = useState<"own" | "straight">("own"), [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState(""), [failed, setFailed] = useState("");
  const [seen, setSeen] = useState<{ key: string; here: ReadonlyMap<string, Here> }>();
  const [list] = useState(listedOnce), fields = useRef<HTMLDivElement>(null);
  const value = (id: string) => values[id]?.trim() ?? "", called = (id: string) => layout.blanks.find((b) => b.id === id)?.name ?? "";
  const goal: Goal = { base: folder, ...(where === "straight" ? { straight: true } : {}) }, key = JSON.stringify([values, where]);
  useEffect(() => { const first = [...fields.current?.querySelectorAll<HTMLInputElement>("input.inp") ?? []].find((field) => !field.value) ?? fields.current?.querySelector<HTMLInputElement>("input.inp"); first?.focus(); }, []);
  useEffect(() => {
    let live = true;
    if (workspace !== mini.context?.workspace) return;
    lookHere(layout, value, goal, list).then((here) => { if (live) { setFailed(""); setSeen({ key, here }); } }, (e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [key]);

  const bad = new Set(layout.blanks.filter((blank) => valueWrong(value(blank.id))).map((blank) => blank.id));
  const rows = rowsOf(layout, value, goal, leftOut, seen?.here), making = toMake(rows), wrong = rows.filter((row) => row.problem), needed = blanksInNames(rows);
  const empty = layout.blanks.filter((blank) => needed.has(blank.id) && !value(blank.id)), already = rows.filter((row) => !row.off && row.state === "here").length;
  const checked = seen?.key === key, ready = checked && !empty.length && !wrong.length && making.length > 0;
  const asked = layout.blanks.filter((blank) => where === "own" || needed.has(blank.id) || rows.some((row) => row.file?.inside?.includes(blank.id)));
  const status = failed || (empty.length ? `Fill in ${blankNames(empty.map((blank) => blank.name))} to go on.` : wrong.length ? `${wrong.length === 1 ? "1 name needs" : `${wrong.length} names need`} another look.` : !checked ? "Checking what is here…"
    : !making.length ? already ? "All of it is here already." : "Tick at least one item." : `Nothing is replaced.${already ? ` ${already === 1 ? "1 item is" : `${already} items are`} here already.` : ""}`);
  const go = () => { if (ready) setRefused(onMake({ layout, values: Object.fromEntries(layout.blanks.map((blank) => [blank.id, value(blank.id)])), goal, leftOut }) ?? ""); };
  const enter = (id: string) => { const all = [...fields.current?.querySelectorAll<HTMLInputElement>("input.inp") ?? []], next = all[asked.findIndex((blank) => blank.id === id) + 1]; if (next) next.focus(); else go(); };

  const field = (blank: Blank): ComponentChildren => {
    const dates = offers.get(blank.id), now = values[blank.id] ?? "", set = (to: string) => setValues((was) => ({ ...was, [blank.id]: to }));
    return <div key={blank.id} class="lay-field">
      <Field label={blank.name} value={now} onInput={set} onEnter={() => enter(blank.id)} placeholder={blank.example || undefined} error={(needed.has(blank.id) && valueWrong(now)) || undefined} hint={!needed.has(blank.id) ? "Only used inside a file. It may stay empty." : undefined} />
      {dates && <span class="lay-dates">{dates.map((date) => <Chip key={date} pressed={fold(now.trim()) === fold(date)} label={`${blank.name}: ${date}`} onClick={() => set(date)}>{date}</Chip>)}</span>}
    </div>;
  };
  return <Sheet title={`New from “${layout.name}”`} sub={folder ? `Made in “${leaf(folder)}”.` : "Made in the workspace folder."} width={720} scrim onClose={onClose} footer={<>
    <Button icon="left" onClick={onBack}>Layouts</Button><span class="lay-sum" role="status">{status}</span>
    <Button kind="primary" disabled={!ready} onClick={go}>{making.length ? `Make ${amountOf(making)}` : "Make folder"}</Button>
  </>}>
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    <div class="lay-fill" data-plain={asked.length || folder ? undefined : ""}>
      {(asked.length > 0 || !!folder) && <div class="lay-fields" ref={fields}>
        {asked.map(field)}
        {folder && <div class="lay-field"><span class="lbl">Where</span><Segmented kind="choice" label="Where it goes" value={where} onChange={(to) => { setWhere(to); setLeftOut(new Set()); }} items={[{ value: "own", label: "A new folder" }, { value: "straight", label: "This folder" }]} /></div>}
      </div>}
      <section class="lay-box" aria-label="What will be made">
        {rows.length ? <PlanTree rows={rows} said={(row) => row.parts.some((part) => typeof part !== "string" && bad.has(part.blank)) ? "This name does not work" : row.problem ?? ""} called={called} value={value} onToggle={(row, on) => setLeftOut((was) => {
          const next = new Set([...was].filter((k) => k !== row.key && !k.startsWith(`${row.key}/`)));
          if (!on) next.add(row.key); else for (const above of was) if (row.key.startsWith(`${above}/`)) next.delete(above);
          return next;
        })} inside={(row) => row.file?.inside ? `${blankNames(row.file.inside.map(called))} filled in inside` : ""} /> : <p class="lay-hint">This layout is empty.</p>}
      </section>
    </div>
  </Sheet>;
}
