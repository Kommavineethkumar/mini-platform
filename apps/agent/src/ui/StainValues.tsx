// Stain (labs, moonshots.html#stain): the stained values of a call, on the Agent's request card, with what the person can do
// about each one by their own press. A value they already trust (their own words, a send they allowed before in this chat)
// can be washed for the rest of the run; any other value can be vouched for, for this one send only ("I wrote this" or
// "I checked this"), after a short wait. Undo marks it again.
//
// Nothing here allows, skips or changes the call: the host still asks in the shell's review, with only Allow once and Don't
// allow (core/stain-wash.ts). This section only changes what the card says and which presses it offers.
import { Button } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { VOUCH_ARM_MS, WASH_UNDO_MS, stainOn, viewStain, type StainItemView, type VouchSaid } from "../core/stain-wash";
import type { Step } from "../core/types";
import type { Controller } from "./controller";

type StainCtl = Pick<Controller, "stainKnown" | "stainRecord" | "washStain" | "vouchStain" | "unwashStain">;

const hasStainCtl = (c: unknown): c is StainCtl => typeof (c as Partial<StainCtl>)?.washStain === "function" && typeof (c as Partial<StainCtl>)?.stainRecord === "function";

/** Re-render once a deadline passes (Undo's 10 seconds). */
function useUntil(at: number | undefined): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!at) return;
    const ms = at - Date.now();
    if (ms <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), ms + 20);
    return () => clearTimeout(t);
  }, [at]);
}

function VouchPanel({ item, onVouch, onCancel }: { item: StainItemView; onVouch: (said: VouchSaid) => void; onCancel: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), VOUCH_ARM_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div class="stain-vouch" role="group" aria-label={`Vouch for ${item.value}`}>
      <span>This exact text came from {item.origin}:</span>
      <code class="stain-val">{item.value}</code>
      <span class="muted">Vouching covers this one send only. Other copies stay marked, and Mini still asks you to allow it.</span>
      <div class="stain-acts">
        <Button size="sm" disabled={!armed} onClick={() => onVouch("wrote")}>I wrote this</Button>
        <Button size="sm" disabled={!armed} onClick={() => onVouch("checked")}>I checked this</Button>
        <Button size="sm" kind="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function ItemRow({ item, c, runId, stepId }: { item: StainItemView; c: StainCtl; runId: string; stepId: string }) {
  const [vouching, setVouching] = useState(false);
  const undoUntil = item.at ? item.at + WASH_UNDO_MS : undefined;
  useUntil(undoUntil);
  const clean = item.state === "washed" || item.state === "vouched";
  const canUndo = clean && !!item.key && !!undoUntil && Date.now() < undoUntil;
  return (
    <li class={`stain-item ${item.state}`}>
      <span class={`stain-mark${clean ? " clean" : ""}`} aria-hidden="true" />
      <span class="stain-body">
        <code class="stain-val" title={item.value}>{item.value}</code>
        <span class="stain-line">{item.line}</span>
      </span>
      {item.key && (
        <span class="stain-acts">
          {item.state === "washable" && <Button size="sm" label={`Wash ${item.value}`} onClick={() => c.washStain(runId, stepId, item.key!)}>Wash</Button>}
          {item.state === "stained" && <Button size="sm" kind="ghost" expanded={vouching} onClick={() => setVouching(!vouching)}>Vouch…</Button>}
          {canUndo && <Button size="sm" kind="ghost" label={`Undo: mark ${item.value} again`} onClick={() => c.unwashStain(runId, stepId, item.key!)}>Undo</Button>}
        </span>
      )}
      {vouching && item.state === "stained" && item.key && (
        <VouchPanel item={item} onCancel={() => setVouching(false)}
          onVouch={(said) => { setVouching(false); c.vouchStain(runId, stepId, item.key!, said); }} />
      )}
    </li>
  );
}

/** The stained values of a waiting step, for the request card. Nothing with the lab off, or on a step with no stain. */
export function StainValues({ step, c, runId: given }: { step: Step; c: Controller; runId?: string }) {
  if (!step.stain || !stainOn((c as Partial<Controller>).mini?.settings) || !hasStainCtl(c)) return null;
  // The run that recorded the step (a sub-agent's step shows on its lead run's card).
  const runs = (c as Partial<Controller>).state?.runs ?? {};
  const runId = Object.values(runs).find((r) => r?.steps?.some((x) => x.id === step.id))?.id ?? given;
  if (!runId) return null;
  const view = viewStain(step.stain, c.stainRecord(runId), c.stainKnown(runId), step.id);
  if (!view.items.length) return null;
  return (
    <div class="stain-values" role="group" aria-label="Text from other sites">
      <ul class="stain-list">{view.items.map((i) => <ItemRow key={`${i.field}\n${i.value}`} item={i} c={c} runId={runId} stepId={step.id} />)}</ul>
      <div class={`stain-note${view.clean ? " clean" : ""}`} role="status">{view.line}</div>
    </div>
  );
}
