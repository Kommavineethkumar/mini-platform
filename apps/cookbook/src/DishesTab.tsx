// The Dishes tab. In a team workspace there are two cookbooks: the person's own, and one that everyone there adds dishes to. One's
// own dishes stay on this device until they are shared, and a shared one is a copy: one's own keeps its notes and its tags.
import { AskForAccess, Avatar, BusyButton, Button, Checkbox, Dialog, EmptyPanel, ErrorNote, KindTile, SearchField, ListRow, Skeleton, useAutoChunk, useListMotion, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { aboutRow } from "./answers";
import { type Desk, words } from "./api";
import { type DishRow, findDishes } from "./dish";
import { dishPicture } from "./dishPicture";
import { type Look, useShownBefore } from "./look";
import { useScrolledOn } from "./motion";
import { Dots, More, type MoreItem, Words } from "./parts";
import type { Side } from "./PlanDialog";
import { moveRows } from "@mini/kit/src/rowStops";
import { counted } from "./sentences";
import { SideSwitch } from "./SideSwitch";
import type { TeamRow } from "./teamDishes";
import { useOnShow } from "./told";
import type { TeamDishes } from "./useTeamDishes";

/** From this many dishes on, there is a search box. */
const SEARCH_FROM = 6;
/** Faces beside "Asha and Ben would like this"; the words name everyone. */
const FACES = 3;

/** What can be done with one of the team's dishes, from its row and from its page. */
export interface TeamActs { open: (d: TeamRow) => void; wish: (d: TeamRow, on: boolean) => void; plan?: (d: TeamRow) => void; keep: (d: TeamRow) => void; takeOff: (d: TeamRow) => void }
export const teamMenu = (d: TeamRow, acts: TeamActs, mayWrite: boolean): MoreItem[] => [
  { label: "Save to your dishes", icon: "plus", onSelect: () => acts.keep(d) },
  ...(mayWrite ? [{ label: "Take off the shared dishes", icon: "trash" as const, onSelect: () => acts.takeOff(d) }] : []),
];

/** Who would like it, and when it comes. */
export function Wished({ row }: { row: TeamRow }) {
  if (!row.planned && !row.wishText) return null;
  return row.planned ? <span class="wished">{`Planned for ${row.planned}`}</span>
    : <span class="wished" data-mine={row.wished || undefined}><span class="faces">{row.wishes.slice(0, FACES).map((p) => <Avatar key={p.id} name={p.name} size={18} />)}</span><Words>{row.wishText}</Words></span>;
}

const notice = (s: TeamDishes): string => (s.offline ? "You are offline. What you change is sent when you are back." : s.dishes && !s.mayWrite ? "You can look at these dishes but not change them." : "");

export function DishesTab({ yours, shared, rows, side, onSide, own, acts, onShare, look }: {
  /** The person's own dishes, drawn. */
  yours: ComponentChildren; shared?: TeamDishes; rows: readonly TeamRow[]; side: Side; onSide: (s: Side) => void; own: number; acts: TeamActs; onShare: () => void;
  /** The shared list as it was left (look.ts). */
  look?: Look;
}) {
  const onShared = !!shared && side === "shared", ready = onShared && !!shared.dishes;
  // Mini draws who else has it open around the shared dishes. Nothing of one's own has a name for anyone else.
  useOnShow("dishes", ready ? "Dishes" : null);
  const looks = onShared && !shared.offline && !!shared.dishes && !shared.mayWrite;
  const note = onShared ? notice(shared) : "";
  return (
    <>
      {shared && <SideSwitch label="Whose dishes" place={shared.place} side={side} onSide={onSide} />}
      {!onShared ? yours
        : !shared.dishes ? (shared.unreachable
          ? <EmptyPanel size="compact" icon="users" announce title="Mini cannot reach your team just now" body="The shared dishes show here once it can. Your own are under Yours." />
          : <Waiting class="waiting" aria-busy="true"><Skeleton width="40%" height={24} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></Waiting>)
        : <>
          {note && <p class="muted" role="status">{note}{looks && <>{" "}<AskForAccess collab={mini.collab} /></>}</p>}
          {rows.length > 0 ? <TeamList look={look} rows={rows} mayWrite={shared.mayWrite} acts={acts} onShare={own > 0 ? onShare : undefined} />
            : <EmptyPanel size="compact" icon="users" title="A cookbook for all of you" body={!shared.mayWrite ? "Nothing is in it yet." : own ? `Share the dishes you cook. Everyone in ${shared.place} can cook them, plan them and say which they would like.` : "Add a dish of your own first. Then you can share it here."}
              {...(shared.mayWrite ? { action: own ? { label: "Share your dishes", onClick: onShare } : { label: "Go to your dishes", onClick: () => onSide("yours") } } : {})} />}
        </>}
    </>
  );
}

function TeamList({ rows, mayWrite, acts, onShare, look }: { look?: Look; rows: readonly TeamRow[]; mayWrite: boolean; acts: TeamActs; onShare?: () => void }) {
  const [query, setQuery] = useState(look?.query ?? ""), list = useRef<HTMLUListElement>(null), search = useRef<HTMLDivElement>(null);
  const found = useMemo(() => findDishes(rows, query) as TeamRow[], [rows, query]), chunk = useAutoChunk(found.length, { resetKey: query, minShown: useShownBefore(look, query) });
  if (look) Object.assign(look, { query, shown: chunk.shown });
  useListMotion(list, found.slice(0, chunk.shown).map((d) => d.id), { view: query ? "found" : "", still: useScrolledOn(found.length, chunk.shown) });
  return (
    <>
      <header class="head">
        <h1 class="mini-home-figure">{query.trim() ? `${counted(found.length, "dish", "dishes")} found` : counted(rows.length, "dish", "dishes")}</h1>
        {mayWrite && onShare && <Button kind="primary" icon="share" onClick={onShare}>Share your dishes</Button>}
      </header>
      {(rows.length >= SEARCH_FROM || query) && <div class="finders" ref={search}><SearchField label="Search by name or ingredient" value={query} onInput={setQuery} /></div>}
      {/* Nothing found is said by the panel below. */}
      <p class="sr-only" role="status">{query.trim() && found.length > 0 ? `${counted(found.length, "dish", "dishes")} found` : ""}</p>
      {found.length === 0 && <EmptyPanel size="compact" announce title="No dish has all of these" secondary={{ label: "Show all dishes", onClick: () => { setQuery(""); search.current?.querySelector("input")?.focus(); } }} />}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="rows mini-home-list" role="list" aria-label="Shared dishes" onKeyDown={moveRows}>
        {found.slice(0, chunk.shown).map((d) => (
          <li key={d.id} data-flip-key={d.id}>
            <ListRow size="lg" wrap lead={<KindTile {...dishPicture(d.name)} />} title={<Words>{d.name}</Words>} tip={d.name} sub={<><Dots text={[aboutRow(d), `From ${d.from}`, d.lately].filter(Boolean).join(" · ")} /><Wished row={d} /></>} data-dish={d.id} data-col="open" onClick={() => acts.open(d)}
              actions={<>
                {mayWrite && !d.planned && <span data-col="wish"><WishButton row={d} acts={acts} /></span>}
                <span data-col="menu"><More label={`More for ${d.name}`} items={[...(acts.plan && mayWrite ? [{ label: "Plan for a day", icon: "cal" as const, onSelect: () => acts.plan?.(d) }] : []), ...teamMenu(d, acts, mayWrite)]} /></span>
              </>} />
          </li>
        ))}
      </ul>
      {chunk.hasMore && <div ref={chunk.sentinelRef} class="sentinel" aria-hidden="true" />}
    </>
  );
}

/** Says that one would like it, or takes that back. The same button for both, so that the focus stays on it. */
export function WishButton({ row, acts }: { row: TeamRow; acts: TeamActs }) {
  if (row.planned) return null;
  return <Button size="sm" label={row.wished ? `Take back your wish for ${row.name}` : `I’d like ${row.name}`} onClick={() => acts.wish(row, !row.wished)}>{row.wished ? "Take back" : "I’d like this"}</Button>;
}

/** Before one's own dishes go to the team: which, who will see them, and what of them. `one`: opened from that dish. */
export function ShareDishesDialog({ dishes, one, shared, rows, desk, onDone, onClose }: { dishes: readonly DishRow[]; one?: { id: string; name: string }; shared: TeamDishes; rows: readonly TeamRow[]; desk: Desk; onDone: () => void; onClose: () => void }) {
  const there = useMemo(() => new Set(rows.filter((r) => r.mine).map((r) => r.own)), [rows]);
  const [query, setQuery] = useState(""), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(one ? [one.id] : [])), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const found = useMemo(() => findDishes(dishes, query), [dishes, query]);
  const toggle = (id: string, on: boolean): void => { const next = new Set(chosen); if (on) next.add(id); else next.delete(id); setChosen(next); setError(""); };
  async function go(): Promise<void> {
    if (busy) return;
    if (!chosen.size) { setError("Choose a dish to share."); return; }
    setBusy(true); setError("");
    try { const r = await shared.share([...chosen]); onDone(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); }
  }
  const again = !!one && there.has(one.id);
  return (
    <Dialog title={again ? `Share your newest ${one.name}` : one ? `Share ${one.name}` : "Share your dishes"} width={440} typed={[...chosen].sort()} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Sharing…" disabled={!shared.live} onClick={() => void go()}>{one || !chosen.size ? "Share" : `Share ${counted(chosen.size, "dish", "dishes")}`}</BusyButton></>}>
      <div class="fields">
        <p data-tells>{`Everyone in ${shared.place} sees ${one ? "this dish as it is now, with its" : "the dishes you choose as they are now, with their"} ingredients and steps.${again ? " It takes the place of the one you shared before." : ""}`}</p>
        <p class="muted">{one ? (dishes.find((d) => d.id === one.id)?.photo ? "Your notes, your tags and the photo stay with you." : "Your notes and tags stay with you.") : dishes.some((d) => d.photo) ? "Your notes, tags and photos stay with you." : "Your notes and tags stay with you."}</p>
        {!one && dishes.length >= SEARCH_FROM && <SearchField label="Search your dishes" value={query} onInput={setQuery} />}
        {!one && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul class="ticks options" role="list" aria-label="Your dishes">
            {found.map((d) => <li key={d.id}><Checkbox checked={chosen.has(d.id)} onChange={(on) => toggle(d.id, on)} label={<Words>{d.name}</Words>} sub={there.has(d.id) ? "Shared already. Choose it to share your newest version" : <Dots text={aboutRow(d)} />} /></li>)}
          </ul>
        )}
        {!one && !found.length && <p class="muted">No dish has all of these.</p>}
        {!shared.live && <p role="status">{shared.offline ? "You are offline. Share it when you are back online." : "The shared dishes are still opening."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
