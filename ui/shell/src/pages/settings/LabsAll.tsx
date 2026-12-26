// The one switch for all of Labs, at the top of Settings › Labs (state/labsAll.ts has what it turns and what it remembers). It leaves
// alone the labs that need a yes of their own (state/labAsks.ts) and lists them right under it, with the same rows and switches as
// everywhere else on the page. docs/design/labs-page.md.
import { Fragment, type ComponentChildren } from "preact";
import { Button, Toggle } from "@mini/kit";
import { LAB_ASKS } from "../../state/labAsks";
import { labsForAll, movesOff, movesOn, type AllOn, type Moves } from "../../state/labsAll";
import { labById, type Lab, type LabId } from "../../state/labs";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";

export interface LabsAllProps {
  labs: readonly Lab[];
  /** The switches have been read. */
  ready: boolean;
  /** A save is under way. */
  busy: boolean;
  /** Labs whose app needs an update before they can be turned on. */
  stale: Readonly<Partial<Record<LabId, true>>>;
  /** What the switch turned on, while it is on. */
  all: AllOn | null;
  own: ReadonlySet<LabId>;
  isOn(lab: Lab): boolean;
  /** Its app is here and its switch could be read. */
  here(lab: Lab): boolean;
  turn(moves: Moves, to: boolean): void;
  row(lab: Lab): ComponentChildren;
}

export function LabsAll({ labs, ready, busy, stale, all, own, isOn, here, turn, row }: LabsAllProps) {
  const mine = labsForAll(labs, here), left = mine.filter((l) => !isOn(l) && !stale[l.id]);
  // Everything turned on by hand is on too.
  const on = !!all || (ready && mine.length > 0 && !left.length);
  const count = mine.filter(isOn).length;
  const old = mine.filter((l) => stale[l.id] && !isOn(l));
  const asks = LAB_ASKS.map((a) => ({ ...a, rows: a.labs.map(labById).filter((l): l is Lab => !!l && here(l)) })).filter((a) => a.rows.length);
  const waiting = asks.flatMap((a) => a.rows).filter((l) => !isOn(l)).length + old.length;
  const turnOn = () => turn(movesOn(mine.filter((l) => !stale[l.id]), isOn, own), true);
  return (
    <SettingGroup id="labs-everything">
      <Setting id="labs-all" title="All Labs features"
        what="Try everything here at once, except what needs a yes of its own."
        sub={<>
          <span class="num" role="status">{!ready ? "" : busy ? "Saving…" : `${count} of ${mine.length} on. `}</span>
          {all ? "Turning this off puts your switches back as they were. Features that come later start off." : on ? "Turning this off leaves only what Mini came with." : ""}
          {all && left.length > 0 && !busy && <span class="lab-update"><Button size="sm" onClick={turnOn}>{left.length === 1 ? `Turn on ${left[0]?.name}` : `Turn on the other ${left.length}`}</Button></span>}
        </>}
        control={<Toggle label="All Labs features" on={on} disabled={!ready || busy} onChange={(to) => (to ? turnOn() : turn(movesOff(mine, isOn, all), false))} />} />
      {asks.length + old.length > 0 && (
        <MoreOptions name="labs-asks" summary={<>Turn on one by one<span class="lab-count num">{waiting ? `${waiting} off` : "All on"}</span></>} open={old.length > 0}>
          {old.length > 0 && <><h4 class="lab-shelf">Need a newer app first</h4>{old.map(row)}</>}
          {asks.map((a) => <Fragment key={a.id}><h4 class="lab-shelf">{a.name}</h4>{a.rows.map(row)}</Fragment>)}
        </MoreOptions>
      )}
    </SettingGroup>
  );
}
