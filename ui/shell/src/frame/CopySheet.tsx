// The sheet of "Copy to another workspace…" (state/boardCopy.ts): where to, what goes along and what stays, and one button. The press on it
// is what copies; nothing else can.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Icon, Radio } from "@mini/kit";
import { workspaceKind } from "@mini/types/workspace";
import { closeCopySheet, copySheet, copyTargets, copyTo, KEPT_IN, mayLeave, RULES_UNREAD, targetState, type CopyAsk } from "../state/boardCopy";
import type { WorkspaceTarget } from "../state/workspaceStepModel";
import "./copySheet.css";

const GOES: [string, string][] = [["grid", "Shapes, frames and lines"], ["edit", "Words and colours"], ["globe", "Links to web pages"]];
const STAYS: [string, string][] = [["chat", "Comments, votes and chat"], ["history", "History and speaker notes"], ["note", "Links to notes, chats and PDFs"]];
const key = (w: WorkspaceTarget): string => `${w.context.account ?? ""}|${w.context.workspace}`;
/** The name a copied board's room has: the shape Canvas gives its own (apps/canvas/src/duplicate.ts `newBoardName`). */
const newBoard = (): string => `canvas.copy.${crypto.randomUUID()}`;
const shapes = (n: number): string => (n === 1 ? "1 shape" : `${n} shapes`);

export function CopySheet() {
  const ask = copySheet.value;
  return ask ? <Ask key={ask.n} ask={ask} /> : null;
}

function Ask({ ask }: { ask: CopyAsk }) {
  const { copy } = ask, what = copy.scope === "selection" ? shapes(copy.count) : copy.scope;
  const [chosen, setChosen] = useState<string | null>(null);
  const [may, setMay] = useState<"yes" | "no" | "unknown" | null>(null), [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const live = useRef(true);
  /** One board for each workspace: pressing again after a failure never makes a second. */
  const boards = useRef(new Map<string, string>());
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { setMay(null); void mayLeave(ask.from).then((m) => { if (live.current) setMay(m); }); }, [turn]);

  const rows = copyTargets(ask.from).map((w) => ({ w, id: key(w), kind: workspaceKind(w.context) === "team" ? "Team" : "Personal", ...targetState(w.context) }));
  const to = rows.find((r) => r.id === chosen) ?? (chosen === null ? rows.find((r) => r.ready) : undefined);
  const can = may === "yes" && !!to?.ready && !busy;
  // The sheet opens before it knows where Canvas is, with only Cancel to press. Once it does, the keyboard goes to the choice, or to the
  // button where there is none, so Enter copies.
  const open = may === "yes" && !!to?.ready;
  useEffect(() => {
    if (open) document.querySelector<HTMLElement>(rows.length === 1 ? ".copy-sheet .df .btn.primary" : ".copy-to input:checked")?.focus();
  }, [open]);
  const go = async () => {
    if (!can || !to) return;
    const board = boards.current.get(to.id) ?? newBoard();
    boards.current.set(to.id, board);
    setBusy(true); setError(undefined);
    try { await copyTo(ask, to.w, board); if (live.current) closeCopySheet(); }
    catch (e) { if (live.current) { setError((e as Error).message); setBusy(false); } }
  };

  if (may === "no" || may === "unknown") return (
    <Dialog class="copy-sheet" title={`Copy ${copy.scope === "selection" ? what : `this ${what}`} to another workspace`} width={480} onClose={closeCopySheet}
      footer={<Button onClick={closeCopySheet}>Close</Button>}>
      {may === "no" ? <Empty icon="lock" title="This stays in its workspace" sub={KEPT_IN} />
        : <Empty icon="warn" title="Nothing was copied" sub={RULES_UNREAD} action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />}
    </Dialog>
  );
  return (
    <Dialog class="copy-sheet" title={`Copy ${copy.scope === "selection" ? what : `this ${what}`} to another workspace`} sub="It becomes a board of your own there. Nothing is shared, and this one stays as it is."
      width={480} onClose={busy ? undefined : closeCopySheet} footer={<>
        <Button onClick={closeCopySheet} disabled={busy}>Cancel</Button>
        <Button kind="primary" onClick={() => void go()} disabled={!can}>{busy ? "Copying…" : `Copy ${what}`}</Button>
      </>}>
      {/* A choice of one is not a choice: it is said, and the button has the keyboard. */}
      {rows.length === 1 ? (
        <p class="copy-one"><Icon name="layers" /><span><b>{rows[0].w.label}</b><small>{rows[0].why ?? rows[0].kind}</small></span></p>
      ) : (
        <fieldset class="copy-to" disabled={busy} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void go(); } }}>
          <legend>Copy to</legend>
          {rows.map((r) => <Radio key={r.id} name="copy-to" checked={r.id === to?.id} disabled={!r.ready} onChange={() => { setChosen(r.id); setError(undefined); }} label={r.w.label} sub={r.why ?? r.kind} />)}
          {rows.length === 0 && <p class="copy-none">You have no other workspace now.</p>}
        </fieldset>
      )}
      <div class="copy-what">
        <List title="Goes along" rows={GOES} />
        <List title="Stays here" rows={STAYS} />
      </div>
      <p class="copy-meta">Named “{copy.title}” there, with {shapes(copy.count)}.</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

function List({ title, rows }: { title: string; rows: [string, string][] }) {
  return <section><h3>{title}</h3><ul>{rows.map(([icon, words]) => <li key={words}><Icon name={icon} size={14} />{words}</li>)}</ul></section>;
}
