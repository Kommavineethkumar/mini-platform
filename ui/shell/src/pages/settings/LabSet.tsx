// One set of labs in Settings › Labs (state/labSets.ts): what it gives, how many of its switches are on, all on or all off at once,
// and its switches one press away. It draws the page's own rows and turns them the page's own way, so it holds no state of theirs.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { Lab } from "../../state/labs";
import { labSetId, type LabSetInfo } from "../../state/labSets";
import { MoreOptions, Setting } from "./SettingsUi";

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
        if (stuck.length) toast(`${countOf(stuck.length)} could not be changed back. Look in Settings › Labs.`);
        else if (undone.length) toast("Your switches are as you had them.");
      }) });
    });
    if (started) setBusy(to ? "on" : "off");
  };
  return (
    <>
      <Setting id={labSetId(set.id)} title={<span class="lab-set-t"><Icon name={set.icon} size={16} />{set.name}</span>} what={set.gives}
        sub={<><span class="num" role="status">{ready ? `${on.length} of ${labs.length} on.` : ""}</span>{away.length > 0 && ` Some need ${away.join(" and ")}, which ${away.length === 1 ? "is" : "are"} not available here.`}</>}
        control={<span class="lab-set-acts">
          {/* The two stay in one place each while a job runs, so the keyboard keeps its button. */}
          {(off.length > 0 || busy === "on" || can.length === 0) && <Button size="sm" label={`Turn on all in ${set.name}`} busy={busy === "on"} disabled={!ready || !can.length || busy === "off"} onClick={() => turn(true)}>Turn on all</Button>}
          {(on.length > 0 || busy === "off") && <Button size="sm" label={`Turn off all in ${set.name}`} busy={busy === "off"} disabled={!ready || busy === "on"} onClick={() => turn(false)}>Turn off all</Button>}
        </span>} />
      <MoreOptions name={labSetId(set.id)} summary={<>Choose one by one<span class="lab-count num">{countOf(labs.length)}</span></>} open={open}>{labs.map((l) => row(l))}</MoreOptions>
    </>
  );
}
