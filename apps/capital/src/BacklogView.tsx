import { AutoChunkSentinel, Empty, Icon, NumberField, mayWriteHere, useAutoChunk, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./BacklogFind.css";
import { ChipGroup } from "./BacklogChips";
import { type BacklogSort, countBy, ENERGIES, isNew, isTyping, matchesQuery, SORTS, sortBacklog, totalTime } from "./backlogFind";
import { type Act, categories, categoryName, filterBacklog, type Row, type ShownRow, USUAL_CATEGORY } from "./core";
import { BacklogEdit, MINUTES_WANTED } from "./BacklogEdit";
import { DryGhost, type DryMark } from "./BarDryRun";
import { focusSoon } from "./focusSoon";
import { ItemRow } from "./ItemRow";
import { MoreMenu } from "./MoreMenu";
import { MoreOptions } from "./MoreOptions";
import { useRowStops } from "./rowStops";
import { useShownRow } from "./showRow";

const label=(text:string, element:preact.ComponentChildren)=><label>{text}{element}</label>;
export function BacklogView({dryMark = null, showRow = null, backlog, act, category, setCategory, energy, setEnergy, expectedOutput, setExpected, setIntention, setTab, setPromotion}: {dryMark?: DryMark | null; showRow?: ShownRow | null; backlog: Row[]; act: Act; category: string; setCategory: (value: string) => void; energy: string; setEnergy: (value: string) => void; expectedOutput: string; setExpected: (value: string) => void; setIntention: (value: string) => void; setTab: (value: string) => void; setPromotion: (value: Row | null) => void}) {
 const [title,setTitle]=useState(""), [minutes,setMinutes]=useState<number | null>(60), [wrong,setWrong]=useState(""), [editing,setEditing]=useState(""), [durationFilter,setDurationFilter]=useState("All"), [energyFilter,setEnergyFilter]=useState("All");
 const [query,setQuery]=useState(""), search=useRef<HTMLInputElement>(null);
 const open = backlog.filter(b=>b.status==="open");
 const [categoryFilter,setCategoryFilter]=useState("All"), [sort,setSort]=useState<BacklogSort>("Newest");
 const base = filterBacklog(backlog, durationFilter, "All").filter(b=>matchesQuery(b, query));
 const energyOk=(b:Row)=>energyFilter === "All" || b.energy === energyFilter, categoryOk=(b:Row)=>categoryFilter === "All" || b.category === categoryFilter;
 const shown = sortBacklog(base.filter(b=>energyOk(b) && categoryOk(b)), sort);
 const energyCounts = countBy(base.filter(categoryOk), "energy", ENERGIES), categoryCounts = countBy(base.filter(energyOk), "category", categories);
 const filtered = durationFilter !== "All" || energyFilter !== "All" || categoryFilter !== "All";
 const narrowed = query.trim() !== "" || filtered;
 useEffect(()=>{
  const onKey=(e:KeyboardEvent)=>{ if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || isTyping(document.activeElement) || !search.current) return; e.preventDefault(); search.current.focus(); };
  window.addEventListener("keydown", onKey);
  return ()=>window.removeEventListener("keydown", onKey);
 },[]);
 const list=useRef<HTMLElement>(null), titleBox=useRef<HTMLInputElement>(null);
 /** Whether the search and the filters let this one through. */
 const passes=(b:Row)=>filterBacklog([b], durationFilter, "All").some(x=>matchesQuery(x, query) && energyOk(x) && categoryOk(x));
 useRowStops(list);
 // The row goes once it is complete: focus goes on to the row that took its place, else to the form (an inert row is the one fading out).
 const complete=async (b:Row)=>{
  const at=shown.indexOf(b);
  if (!await act("backlog.complete",{id:b.id},`Completed “${String(b.title)}”`)) return;
  goOn(at);
 };
 const remove=async (b:Row)=>{
  const at=shown.indexOf(b);
  if (await act("backlog.delete",{id:b.id},`Deleted “${String(b.title)}”`)) goOn(at);
 };
 const add=async ()=>{
  if (minutes === null) { setWrong(MINUTES_WANTED); list.current?.querySelector<HTMLElement>('.plan-form [type="number"]')?.focus(); return; }
  const item = {title,category,energy,minutes,expectedOutput};
  // One that the list does not show would look as if it had not been added.
  if (!await act("backlog.add",item,passes({...item,id:"",status:"open"}) ? undefined : `Added “${title.trim()}”. ${filtered ? "The filters hide" : "The search hides"} it here`)) return;
  // Ready for the next one: the words go; the length, category and energy stay, as things listed together are often alike.
  setTitle("");setExpected("");titleBox.current?.focus();
 };
 const goOn=(at:number)=>{
  focusSoon(()=>{ const rows=[...list.current?.querySelectorAll("article:not([inert])") ?? []].filter(r=>r.querySelector("button")); return (rows[Math.min(at,rows.length-1)] ?? list.current)?.querySelector<HTMLElement>("button, input"); });
 };
 const clearFilters=()=>{setQuery("");setDurationFilter("All");setEnergyFilter("All");setCategoryFilter("All");};
 // The first rows at once, the rest as the list is scrolled: a row being changed or named by the search bar or the launcher is always among them.
 const view = [query, durationFilter, energyFilter, categoryFilter].join("|"), named = [editing, dryMark?.id, showRow?.id];
 const chunk = useAutoChunk(shown.length, {resetKey: `${view}|${sort}`, minShown: 1 + shown.reduce((last,b,i)=>named.includes(String(b.id)) ? i : last, -1)});
 const rows = shown.slice(0, chunk.shown);
 useShownRow(list, showRow, shown, clearFilters);
 /** Back to the row as it reads, with the keyboard on the menu that opened the edit. */
 const closeEdit=(b:Row)=>{ setEditing(""); focusSoon(()=>[...list.current?.querySelectorAll<HTMLElement>("article:not([inert])") ?? []].find(r=>r.dataset.flipKey === String(b.id))?.querySelector<HTMLElement>(".ib")); };
 useListMotion(list, rows.map(b=>String(b.id)), {view});
 return <section ref={list}><h2>Backlog</h2><form class="plan-form" onSubmit={e=>{e.preventDefault();void add();}}>{label("Title",<input ref={titleBox} required value={title} onInput={e=>setTitle(e.currentTarget.value)}/>)}{<NumberField label="Minutes" min={1} value={minutes} error={wrong || undefined} onInput={v=>{setWrong("");setMinutes(v);}}/>}<MoreOptions hasValue={category !== USUAL_CATEGORY || energy !== "Medium" || expectedOutput !== ""}>{label("Category",<select value={category} onChange={e=>setCategory(e.currentTarget.value)}>{categories.map(c=><option key={c} value={c}>{categoryName(c)}</option>)}</select>)}{label("Energy",<select value={energy} onChange={e=>setEnergy(e.currentTarget.value)}>{["Low","Medium","High"].map(x=><option key={x}>{x}</option>)}</select>)}{label("What will be done by the end?",<input value={expectedOutput} onInput={e=>setExpected(e.currentTarget.value)}/>)}</MoreOptions><button type="submit" class="primary">Add to backlog</button></form>{open.length > 0 && <div class="backlog-find"><label class="backlog-search"><span class="sr-only">Search backlog</span><Icon name="search" size={14}/><input ref={search} type="search" placeholder="Search backlog" value={query} onInput={e=>setQuery(e.currentTarget.value)} onKeyDown={e=>{if (e.key === "Escape") { e.preventDefault(); if (query) setQuery(""); else e.currentTarget.blur(); }}}/>
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a drawn key hint, not a control; read out it became part of the field's name. */}
<<<<<<< ours
      <kbd class="kbd" aria-hidden="true" title="Press / to search">/</kbd></label><span class="backlog-count" aria-live="polite">{narrowed ? <>{`${shown.length} of ${open.length}`}<span class="sr-only"> items shown</span></> : `${open.length} open`}</span>{shown.length > 0 && <span class="backlog-time" title="Total time of the shown items">· {totalTime(shown)}</span>}</div>}{(open.length > 1 || filtered) && <div class="backlog-filters"><div class="filters">{label("Length",<select value={durationFilter} onChange={e=>setDurationFilter(e.currentTarget.value)}><option value="All">Any</option><option value="15">Up to 15 min</option><option value="30">Up to 30 min</option><option value="60">Up to 1 h</option></select>)}<ChipGroup label="Energy filter" name="Energy" values={ENERGIES} counts={energyCounts} selected={energyFilter} onSelect={setEnergyFilter}/>{open.length > 1 && <label class="backlog-sort">Sort<select value={sort} onChange={e=>setSort(e.currentTarget.value as BacklogSort)}>{SORTS.map(x=><option key={x}>{x}</option>)}</select></label>}</div><ChipGroup label="Category filter" values={categories} show={categoryName} counts={categoryCounts} selected={categoryFilter} onSelect={setCategoryFilter}/></div>}{open.length === 0 ? <Empty icon="list" title={<>Nothing in your backlog yet.{" "}</>} sub="Add what you want to do one day. When you have an hour for it, press Plan this hour." /> : shown.length === 0 && <p class="quiet">Nothing matches {query.trim() && !filtered ? "your search" : "these filters"}. <button type="button" class="backlog-clear" onClick={()=>{clearFilters();search.current?.focus();}}>Clear filters</button></p>}{dryMark?.ghost && <DryGhost ghost={dryMark.ghost}/>}{rows.map(b=><ItemRow key={b.id} editing={editing === b.id} data-row={String(b.id)} data-flip-key={String(b.id)} class={`cap-row${dryMark?.id === b.id ? " dry-mark" : ""}`}>{editing === b.id ? <BacklogEdit item={b} onSave={async patch=>{if (!Object.keys(patch).length || await act("backlog.update",{id:b.id,...patch},`Saved “${patch.title ?? String(b.title)}”`)) closeEdit(b);}} onCancel={()=>closeEdit(b)}/> : <><div class="row-main"><strong>{String(b.title)}</strong>{isNew(b) && <span class="backlog-new" title="Added in the last day">New</span>}<p>{[Number(b.minutes) > 0 && totalTime([b]), b.energy && `${String(b.energy)} energy`, categoryName(b.category)].filter(Boolean).join(" · ")}</p></div><div class="row-acts"><button type="button" aria-label={`Plan this hour: ${String(b.title)}`} onClick={()=>{setIntention(String(b.title));setExpected(String(b.expectedOutput??""));setCategory(String(b.category));setTab("Today");focusSoon(()=>document.getElementById("intention"));}}>Plan this hour</button> <MoreMenu label={`More for ${String(b.title)}`} items={[{label:"Mark complete", onSelect:()=>void complete(b)}, {label:"Edit", onSelect:()=>setEditing(String(b.id))}, ...(mayWriteHere(mini) ? [{label:"Share to Board…", onSelect:()=>setPromotion(b)}] : []), {label:"Delete", danger:true, onSelect:()=>void remove(b)}]}/></div></>}</ItemRow>)}<AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore}/></section>;
=======
      <kbd class="kbd" aria-hidden="true" title="Press / to search">/</kbd></label><span class="backlog-count" aria-live="polite">{narrowed ? <>{`${shown.length} of ${open.length}`}<span class="sr-only"> items shown</span></> : `${open.length} open`}</span>{shown.length > 0 && <span class="backlog-time" title="Total time of the shown items">· {totalTime(shown)}</span>}</div>}{(open.length > 1 || filtered) && <div class="backlog-filters"><div class="filters">{label("Length",<select value={durationFilter} onChange={e=>setDurationFilter(e.currentTarget.value)}><option value="All">Any</option><option value="15">Up to 15 min</option><option value="30">Up to 30 min</option><option value="60">Up to 1 h</option></select>)}<ChipGroup label="Energy filter" name="Energy" values={ENERGIES} counts={energyCounts} selected={energyFilter} onSelect={setEnergyFilter}/>{open.length > 1 && <label class="backlog-sort">Sort<select value={sort} onChange={e=>setSort(e.currentTarget.value as BacklogSort)}>{SORTS.map(x=><option key={x}>{x}</option>)}</select></label>}</div><ChipGroup label="Category filter" values={categories} show={categoryName} counts={categoryCounts} selected={categoryFilter} onSelect={setCategoryFilter}/></div>}{open.length === 0 ? <Empty icon="list" title={<>Nothing in your backlog yet{" "}</>} sub="Add what you want to do one day. When you have an hour for it, press Plan this hour." /> : shown.length === 0 && <p class="quiet">Nothing matches {query.trim() && !filtered ? "your search" : "these filters"}. <button type="button" class="backlog-clear" onClick={()=>{clearFilters();search.current?.focus();}}>Clear filters</button></p>}{dryMark?.ghost && <DryGhost ghost={dryMark.ghost}/>}{rows.map(b=><ItemRow key={b.id} editing={editing === b.id} data-row={String(b.id)} data-flip-key={String(b.id)} class={`cap-row${dryMark?.id === b.id ? " dry-mark" : ""}`}>{editing === b.id ? <BacklogEdit item={b} onSave={async patch=>{if (await act("backlog.update",{id:b.id,...patch},`Saved “${patch.title}”`)) closeEdit(b);}} onCancel={()=>closeEdit(b)}/> : <><div class="row-main"><strong>{String(b.title)}</strong>{isNew(b) && <span class="backlog-new" title="Added in the last day">New</span>}<p>{[Number(b.minutes) > 0 && totalTime([b]), b.energy && `${String(b.energy)} energy`, categoryName(b.category)].filter(Boolean).join(" · ")}</p></div><div class="row-acts"><button type="button" aria-label={`Plan this hour: ${String(b.title)}`} onClick={()=>{setIntention(String(b.title));setExpected(String(b.expectedOutput??""));setCategory(String(b.category));setTab("Today");focusSoon(()=>document.getElementById("intention"));}}>Plan this hour</button> <MoreMenu label={`More for ${String(b.title)}`} items={[{label:"Mark complete", onSelect:()=>void complete(b)}, {label:"Edit", onSelect:()=>setEditing(String(b.id))}, ...(mayWriteHere(mini) ? [{label:"Share to Board…", onSelect:()=>setPromotion(b)}] : []), {label:"Delete", danger:true, onSelect:()=>void remove(b)}]}/></div></>}</ItemRow>)}<AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore}/></section>;
>>>>>>> theirs
}
