import { Button } from "@mini/kit";
import { useState } from "preact/hooks";
import type { MemoryItem } from "../core/memory";
import type { Controller } from "./controller";
import { Confirm } from "./bots/Confirm";

/** A suggestion learned while a page was trying to give the agent instructions: it waits held, and Save asks again. */
export const heldSuggestion = (it: MemoryItem) => it.status === "proposed" && it.source.flagged === true;

/** Where a held suggestion came from, in words: the pages the run had read, or a page when none was kept. */
export const heldSource = (it: MemoryItem) => `Source: ${it.source.web?.length ? it.source.web.slice(0, 3).join(", ") : "a web page the agent read"}, not you.`;

/** Both Suggested and Notebook must ask twice for a flagged proposal (AGT-27). */
export function MemoryProposalActions({ c, it, label }: { c: Controller; it: MemoryItem; label: "Keep" | "Save" }) {
  const [confirmSave, setConfirmSave] = useState(false);
  return heldSuggestion(it) ? (
    <>
      <Button size="sm" onClick={() => setConfirmSave(true)}>{label}</Button>
      <Button size="sm" kind="primary" onClick={() => void c.declineMemory(it.id)}>No thanks</Button>
      {confirmSave && (
        <Confirm title="Save this anyway?" confirmLabel="Save anyway"
          body={<>A page the agent read while learning “{it.text}” tried to give it instructions. Once saved, the agent uses this in later tasks. {heldSource(it)}</>}
          onConfirm={async () => { await c.acceptMemory(it.id); setConfirmSave(false); }}
          onCancel={() => setConfirmSave(false)} />
      )}
    </>
  ) : (
    <>
      <Button size="sm" kind="primary" onClick={() => void c.acceptMemory(it.id)}>{label}</Button>
      <Button size="sm" onClick={() => void c.declineMemory(it.id)}>No thanks</Button>
    </>
  );
}
