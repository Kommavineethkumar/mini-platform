// "Open in Tables" as the table dialog and the Tables list show it, and the small "In Tables" mark by a table that was saved
// before. The name and the folder are always read before anything is written: under the button in the dialog, after a first press
// in the list, and in the row of the pencil's menu (Pencil.tsx). The saving itself is desk.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Spinner } from "@mini/kit";
import type { LabsApi } from "../labs/useReaderLabs";
import { useDesk, type Outcome, type Step, type TableRef } from "./desk";
import { FOLDER } from "./names";
import type { Made } from "./store";

export const WAITING = "Waiting for your answer in Requests.";
export const willSave = (name: string): string => `Saves ${name} in ${FOLDER}`;

export interface OpenApi {
  /** Files and Tables are here: without them nothing of this is shown. */
  here: boolean;
  made: Made | null;
  gone: boolean;
  step: Step | null;
  /** The name it would get; "" until it is known. */
  name: string;
  press(): Promise<Outcome>;
}
/** One table's way to Tables. `armed`: the name is about to be shown, so the folder is looked into for a free one. */
export function useOpen(api: LabsApi, table: TableRef, label: string, armed: boolean): OpenApi {
  const desk = useDesk(api, true), made = desk.madeFrom(table), gone = !!made && desk.isGone(made), step = desk.step(table), fresh = !made || gone;
  const [name, setName] = useState("");
  useEffect(() => {
    if (!armed || !desk.here || !fresh || step) return;
    let stop = false;
    void desk.nameFor(label).then((n) => { if (!stop) setName(n); });
    return () => { stop = true; };
  }, [armed, desk.here, fresh, step, label, api.deps.session.state.generation]);
  return { here: desk.here, made, gone, step, name, press: async () => (made && !gone ? desk.open(made) : name ? desk.make(table, name) : { ok: false, text: "" }) };
}

/** `ask`: the first press only shows what will be saved, and the second saves it. */
export function OpenInTables({ api, table, label, ask, onDone }: { api: LabsApi; table: TableRef; label: string; ask?: boolean; onDone?(): void }) {
  const [asked, setAsked] = useState(!ask), [problem, setProblem] = useState("");
  const open = useOpen(api, table, label, asked), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  if (!open.here) return null;
  const { made, gone, step, name } = open, again = made && !gone;
  const press = async () => {
    if (!asked && !again) { setAsked(true); return; }
    setProblem("");
    const said = await open.press();
    if (said.ok) { if (said.text) api.deps.tell(said.text); if (live.current) { if (ask) setAsked(false); onDone?.(); } }
    // Put away by then (the dialog was closed): the words still have to reach the person.
    else if (said.text) { if (said.gone) setAsked(true); if (live.current) setProblem(said.text); else api.deps.problem(said.text); }
  };
  const line = step === "waiting" ? WAITING : step ? "Saving…" : problem || (again ? `Saved as ${made.path.slice(FOLDER.length + 1)} in ${FOLDER}.` : asked && name ? `${willSave(name)}, a folder in this workspace.` : "");
  return (
    <div class="tm-open">
      <p class="labs-note" role="status" data-problem={problem && !step ? "" : undefined}>{line}</p>
      <Button size="sm" icon={step ? undefined : "grid"} busy={!!step} disabled={!!step || (asked && !again && !name)} onClick={() => void press()}>
        {step && <Spinner size={12} />}{gone ? "Make it again" : asked && ask && !again ? "Save and open" : "Open in Tables"}
      </Button>
    </div>
  );
}

/** By a table on its page: it went to Tables, and a press opens the same file again. */
export function InTables({ api, table, label }: { api: LabsApi; table: TableRef; label: string }) {
  const open = useOpen(api, table, label, true), { made, gone, step } = open;
  if (!open.here || !made) return null;
  const file = made.path.slice(FOLDER.length + 1);
  const again = open.name ? willSave(open.name) : "";
  const press = async () => { const said = await open.press(); if (said.text) (said.ok ? api.deps.tell : api.deps.problem)(said.text); };
  return (
    <button type="button" class="tm-in" data-gone={gone ? "" : undefined} disabled={!!step || (gone && !open.name)} title={gone ? again || undefined : `Open ${file} in Tables`}
      aria-label={gone ? `${file} is gone. Make it again. ${again}` : `In Tables. Open ${file}`} onClick={() => void press()}>
      <Icon name="grid" size={11} />{step === "waiting" ? "Waiting in Requests" : step ? "Saving…" : gone ? "Make it again" : "In Tables"}
    </button>
  );
}
