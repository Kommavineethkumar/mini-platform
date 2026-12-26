// One set of labs in Settings › Labs (state/labSets.ts): what it gives, how many of its switches are on, and one button for all of
// them. Its name opens the switches, so five sets are five short rows. It draws the page's own rows and turns them the page's own way, so it holds no state of theirs.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, Icon, RollingTally } from "@mini/kit";
import type { Lab } from "../../state/labs";
import { andList } from "../../state/unsaved";
import { labSetId, type LabSetInfo } from "../../state/labSets";
import { Room, Setting } from "./SettingsUi";

const countOf = (n: number) => (n === 1 ? "1 switch" : `${n} switches`);

export interface LabSetProps {
  set: LabSetInfo;
  labs: readonly Lab[];
  /** The switches have been read. */
  ready: boolean;
  isOn(lab: Lab): boolean;
  /** The app the lab needs and that is not here, by name. */
  needs(lab: Lab): string | null;
  /** Turns these labs, as one job: the page's own `flipAll`. False when there was nothing to turn. */
  flip(labs: readonly Lab[], to: (lab: Lab) => boolean | null, end: (done: readonly Lab[], failed: readonly Lab[]) => void): boolean;
  /** What a switch goes back to with Undo: null for one that follows the lab it comes with. */
  was(lab: Lab): boolean | null;
  toast(text: string, action?: { label: string; run: () => void }): void;
  row(lab: Lab): ComponentChildren;
}

export function LabSet({ set, labs, ready, isOn, needs, flip, was, toast, row }: LabSetProps) {
  const [busy, setBusy] = useState<"on" | "off" | null>(null), [open, setOpen] = useState(false);
  const can = labs.filter((l) => !needs(l)), on = can.filter(isOn), off = can.filter((l) => !isOn(l));
  const away = [...new Set(labs.map(needs).filter((n): n is string => !!n))];
  const turn = (to: boolean) => {
    const move = to ? off : on;
    if (busy || !move.length) return;
    const before = new Map(move.map((l) => [l.id, was(l)]));
    const started = flip(move, () => to, (done, failed) => {
      setBusy(null);
      // One that stayed says why on its row, or offers its app's update there, so the rows come into sight.
      if (failed.length) setOpen(true);
      const not = failed.length ? `${countOf(failed.length)} could not be turned ${to ? "on" : "off"}. ${failed.length === 1 ? "Its row says" : "Their rows say"} why.` : "";
      if (!done.length) { if (not) toast(not); return; }
      const all = !not && done.length === can.length;
      toast([`${set.name}: ${all ? "all" : countOf(done.length)} ${to ? "on" : "off"}.`, not].filter(Boolean).join(" "), { label: "Undo", run: () => flip(done, (l) => before.get(l.id) ?? null, (undone, stuck) => {
        if (stuck.length) toast(`${countOf(stuck.length)} could not be changed back. Look in Settings › Advanced › Labs.`);
        else if (undone.length) toast("Your switches are as you had them.");
      }) });
    });
    if (started) setBusy(to ? "on" : "off");
  };
  // One button: it turns on what is off, and only a set that is all on offers the way back there. It stays in place while a job runs,
  // so the keyboard keeps it. A set that is partly on is turned off from inside.
  const to = busy ? busy === "on" : off.length > 0 || can.length === 0;
  const all = to ? "Turn on all" : "Turn off all";
  const listId = `${labSetId(set.id)}-switches`;
  return (
    <>
      <Setting id={labSetId(set.id)} what={set.gives}
        title={<span class="lab-set-h">
          <button type="button" class="lab-set-t" aria-expanded={open} aria-controls={open ? listId : undefined} title={open ? "Hide the switches" : "Show the switches"} onClick={() => setOpen(!open)}><Icon name={set.icon} size={16} />{set.name}</button>
          <span class="lab-count num" role="status">{ready ? <><RollingTally value={on.length} />{` of ${labs.length} on`}</> : ""}</span>
        </span>}
        sub={away.length > 0 ? `Some need ${andList(away)}, which ${away.length === 1 ? "is" : "are"} not available here.` : undefined}
        control={<Button size="sm" label={`${all} in ${set.name}`} busy={!!busy} disabled={!ready || !can.length} onClick={() => turn(to)}>{all}</Button>} />
      <Room shows={open ? "open" : ""}>{open && <div class="lab-rows" id={listId}>
        {labs.map((l) => row(l))}
        {to && on.length > 0 && <div class="lab-set-off"><Button size="sm" kind="ghost" label={`Turn off all in ${set.name}`} disabled={!ready || !!busy} onClick={() => turn(false)}>Turn off all</Button></div>}
      </div>}</Room>
    </>
  );
}
