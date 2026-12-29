// The Shopping tab. In a team workspace there are two lists: the person's own, and one that everyone there adds to and ticks off.
// What is on one's own list stays on this device until it is moved.
import { mini } from "@mini/sdk";
import { AskForAccess, BusyButton, Button, Dialog, EmptyPanel, ErrorNote, Skeleton, Waiting } from "@mini/kit";
import { useState } from "preact/hooks";
import { toBuyText } from "./answers";
import { BuyAgainDialog } from "./BuyAgainDialog";
import { call, type Desk, type ShopList, words } from "./api";
import type { Side } from "./PlanDialog";
import { counted } from "./sentences";
import { isLeft, linesOf, readShopping } from "./shopping";
import { ShoppingPage, withTick } from "./ShoppingPage";
import { SideSwitch } from "./SideSwitch";
import { useOnShow } from "./told";
import { TripDialog, TripsLine } from "./TripsLine";
import type { SharedShopping } from "./useSharedList";
import type { Trips } from "./useTrips";
import type { ListOut } from "./worker";

const notice = (s: SharedShopping): string => (s.offline ? "You are offline. What you change is sent when you are back." : s.shop && !s.shop.mayWrite ? "You can look at this list but not change it." : "");

export function ShoppingTab({ list, shared, trips, side, onSide, desk, onList, hasPlan, onPlan }: {
  list: ListOut; shared?: SharedShopping; trips?: Trips; side: Side; onSide: (s: Side) => void; desk: Desk; onList: (l: ListOut) => void; hasPlan: boolean; onPlan: () => void;
}) {
  const [moving, setMoving] = useState(false), [going, setGoing] = useState(false), [again, setAgain] = useState(false);
  const there = shared?.shop?.list.left ?? 0, movable = !!shared?.shop?.mayWrite && list.left > 0;
  const own: ShopList = {
    list, mayWrite: true,
    add: (text) => call("cookbook.shopping.add.v1", { text }),
    tick: async (id, ticked) => { onList(withTick(list, id, ticked)); return (await call("cookbook.shopping.tick.v1", { id, ticked })).message; },
    change: (id, to) => call("cookbook.shopping.change.v1", { id, ...to }),
    remove: (what) => call("cookbook.shopping.remove.v1", what),
  };
  const onShared = !!shared && side === "shared", ready = onShared && !!shared.shop;
  const offer = !!shared?.shop?.mayWrite && !!shared.again?.things.length;
  // Mini draws who else has it open around the shared list. Nothing of one's own list has a name for anyone else.
  useOnShow("shopping", ready ? "Shopping list" : null);

  /** On the shared list first, then off this one: nothing is lost between the two. */
  async function move(): Promise<void> {
    if (!shared) return;
    const lines = linesOf(readShopping(await mini.kv.get<unknown>("shopping"))).filter(isLeft);
    if (!lines.length) throw new Error("There is nothing left to buy on your list.");
    const back = await shared.take(lines);
    let r: { undo?: { action: string; input: Record<string, unknown> } };
    try { r = await call("cookbook.shopping.remove.v1", { ids: lines.map((l) => l.id) }); } catch (e) { await back().catch(() => { /* what a teammate changed since stays there */ }); throw e; }
    setMoving(false);
    onSide("shared");
    await desk.refresh();
    desk.tell(`Moved ${counted(lines.length, "thing")} to the shared list.`, async () => { if (r.undo) await mini.call(r.undo.action, r.undo.input); await back(); });
  }

  const planned = <EmptyPanel size="compact" icon="list" title="Nothing on the list" body={hasPlan ? "Type what you need, or add what your planned dishes need." : "Type what you need, or plan a few dishes and add what they need."} secondary={{ label: hasPlan ? "Go to this week" : "Plan some dishes", onClick: onPlan }} />;
  const looks = onShared && !shared.offline && !!shared.shop && !shared.shop.mayWrite;
  const note = onShared ? notice(shared) : "";
  return (
    <>
      {shared && <SideSwitch label="Whose list" place={shared.place} side={side} onSide={onSide} toBuy={there} />}
      {!onShared ? <ShoppingPage key="yours" shop={own} desk={desk} basics empty={planned} more={movable ? [{ label: "Move to the shared list", icon: "users", onSelect: () => setMoving(true) }] : []} />
        : !shared.shop ? (shared.unreachable
          ? <EmptyPanel size="compact" icon="users" announce title="Mini cannot reach your team just now" body="The shared list shows here once it can. Your own is under Yours." />
          : <Waiting class="waiting" aria-busy="true"><Skeleton height={34} radius={8} /><Skeleton height={44} radius={8} /><Skeleton height={44} radius={8} /></Waiting>)
        : <>
          {note && <p class="muted" role="status">{note}{looks && <>{" "}<AskForAccess collab={mini.collab} /></>}</p>}
          <ShoppingPage key="shared" shop={shared.shop} desk={desk} top={trips && <TripsLine trips={trips} desk={desk} onChange={() => setGoing(true)} />}
            more={[
              ...(offer ? [{ label: "Buy again", icon: "refresh" as const, onSelect: () => setAgain(true) }] : []),
              ...(trips?.mayWrite ? [{ label: trips.own ? "Change when you go shopping" : "Say when you go shopping", icon: "cal" as const, onSelect: () => setGoing(true) }] : []),
            ]} empty={
            <EmptyPanel size="compact" icon="users" title="One list for all of you" body={shared.shop.mayWrite ? `Everyone in ${shared.place} can add to it, and sees what is ticked off while someone is shopping.` : "Nothing is on it yet."}
              secondary={offer ? { label: "Buy something again", onClick: () => setAgain(true) } : movable ? { label: `Move ${counted(list.left, "thing")} from your list`, onClick: () => setMoving(true) } : undefined} />} />
        </>}
      {going && trips && <TripDialog trips={trips} desk={desk} onClose={() => setGoing(false)} />}
      {again && shared?.again && <BuyAgainDialog again={shared.again} desk={desk} onClose={() => setAgain(false)} />}
      {moving && shared && <MoveDialog count={list.left} costs={list.groups.some((g) => g.items.some((i) => i.from || i.cost !== undefined))} shared={shared} onMove={move} onClose={() => setMoving(false)} />}
    </>
  );
}

/** Before one's own list goes to the team: who will see it, and what of it. */
function MoveDialog({ count, costs, shared, onMove, onClose }: { count: number; costs: boolean; shared: SharedShopping; onMove: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function go(): Promise<void> {
    if (busy) return;
    setBusy(true); setError("");
    try { await onMove(); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="Move to the shared list" width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Moving…" disabled={!shared.live} onClick={() => void go()}>{`Move ${counted(count, "thing")}`}</BusyButton></>}>
      <div class="fields">
        <p data-tells>{`What is still to buy moves from your list. Everyone in ${shared.place} sees it, with the amounts and the dishes and days it is for.`}</p>
        <p class="muted">{costs ? "Your dishes, your plan, and where you buy things and what they cost stay with you." : "Your dishes and your plan stay with you."}</p>
        {!shared.live && <p role="status">{shared.offline ? "You are offline. Move it when you are back online." : "The shared list is still opening."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
export const sharedTitle = (s: SharedShopping | undefined): string | undefined => (s?.shop ? toBuyText(s.shop.list.left) : undefined);
