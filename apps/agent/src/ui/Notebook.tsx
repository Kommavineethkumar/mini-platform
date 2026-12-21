// Notebook (labs, `labsNotebook`): the Memory sheet's first tab while the lab is on. What the agent remembers about the
// person, as plain lines they can read: each says who said it (the person, or the agent inferring it) and where it came
// from (which chat, when, what the run had read). Every line can be edited, struck out or forgotten. Lines whose words
// came from outside the person, or that read like an instruction, wait under "Waiting for you" and are not used until
// the person keeps them. "Show what the last answer used" lights up the lines put in front of the agent for the last
// answer in this chat. The model is `core/memory/notebook.ts`; this view only reads it and calls the controller.
import { Button, Empty, Field, Icon, IconButton } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { notebookPage, saidBy, saidByWords, whereWords, type MemoryItem } from "../core/memory";
import type { Run } from "../core/types";
import { MemoryProposalActions } from "./MemoryProposalActions";
import type { Controller, UiState } from "./controller";

/** The Notebook's recorded note IDs for the exact latest run, if its recorded list is available. */
export function lastAnswerUsed(conv: { lastRunId?: string } | undefined, runs: Record<string, Pick<Run, "memory">>): string[] | undefined {
  const run = conv?.lastRunId ? runs[conv.lastRunId] : undefined;
  return run?.memory?.ids;
}

type ForgetLine = (id: string, trigger: EventTarget | null) => void;
type MoveLine = (id: string, struck: boolean, trigger: EventTarget | null) => void;

function Line({ c, s, it, used, forget, move, waiting }: { c: Controller; s: UiState; it: MemoryItem; used: boolean; forget: ForgetLine; move: MoveLine; waiting?: string }) {
  const [edit, setEdit] = useState<string | undefined>();
  const draft = useRef<string>();
  const changeEdit = (value?: string) => { draft.current = value; setEdit(value); };
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [composing, paintComposition] = useState(false);
  const composingNow = useRef(false);
  const setComposition = (active: boolean) => { composingNow.current = active; paintComposition(active); };
  const takeInput = (value: string) => {
    if (draft.current !== undefined && !busy.current) changeEdit(value);
  };
  const cancel = () => {
    if (busy.current) return;
    setComposition(false);
    changeEdit(undefined);
  };
  const chat = it.source.chatId ? s.convs.find((x) => x.id === it.source.chatId)?.title : undefined;
  const by = saidBy(it);
  const save = async () => {
    const value = draft.current;
    if (value === undefined || busy.current || composingNow.current) return;
    busy.current = true;
    setSaving(true);
    try {
      if (await c.editMemory(it.id, value)) changeEdit(undefined);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  // Striking or forgetting this line can move it out of the list that owns its editor.
  const protectEdit = saving || composing || (edit !== undefined && edit !== it.text);
  const beforeLeavingLine = (action: () => void) => {
    if (busy.current || composingNow.current || (draft.current !== undefined && draft.current !== it.text)) return;
    action();
  };
  const editHint = protectEdit ? "Save or cancel this edit first." : undefined;
  const proposed = it.status === "proposed";
  const struck = !!it.struck;
  return (
    <li class={`nb-line${used ? " used" : ""}${struck ? " struck" : ""}${waiting ? " waiting" : ""}`} data-said={by} data-notebook-id={it.id} tabIndex={-1}>
      <div class="nb-body">
        {edit === undefined ? (
          struck ? <s class="nb-text">{it.text}</s> : <div class="nb-text">{it.text}</div>
        ) : (
          <Field value={edit} ariaLabel="Notebook wording" onInput={takeInput} disabled={saving} autoFocus onEnter={() => void save()}
            onCompositionStart={() => setComposition(true)}
            onCompositionEnd={(value) => { setComposition(false); takeInput(value); }}
            trailing={<><Button size="sm" kind="primary" onClick={() => void save()} disabled={saving || composing}>{saving ? "Saving…" : "Save"}</Button><Button size="sm" onClick={cancel} disabled={saving}>Cancel</Button></>} />
        )}
        <div class="nb-from">
          <span class={`nb-said ${by === "inferred" ? "inferred" : "you"}`}>{by === "inferred" ? "Inferred" : "Your words"}</span>
          <span>{saidByWords(it)} · {whereWords(it, chat)}</span>
        </div>
        {waiting && <div class="nb-why"><Icon name="warn" size={11} />{waiting}</div>}
        {used && <div class="nb-usedline"><Icon name="eye" size={11} />Used in the last answer</div>}
      </div>
      <div class="nb-acts">
        {proposed ? (
          <MemoryProposalActions c={c} it={it} label="Keep" />
        ) : waiting ? (
          <>
            <Button size="sm" kind="primary" onClick={() => void c.keepHeldMemory(it.id)}>Keep</Button>
            <IconButton icon="trash" size={13} label={`Forget: ${it.text}`} onClick={(e) => forget(it.id, e.currentTarget)} />
          </>
        ) : struck ? (
          <>
            <Button size="sm" onClick={(e) => move(it.id, false, e.currentTarget)}>Restore</Button>
            <IconButton icon="trash" size={13} label={`Forget: ${it.text}`} onClick={(e) => forget(it.id, e.currentTarget)} />
          </>
        ) : (
          <>
            {!it.digest && <IconButton icon="edit" size={13} label={`Edit: ${it.text}`} onClick={() => { if (!busy.current && draft.current === undefined) changeEdit(it.text); }} />}
            <IconButton icon="minus" size={13} label={`Strike out: ${it.text}`} disabled={protectEdit} title={editHint}
              onClick={(e) => beforeLeavingLine(() => move(it.id, true, e.currentTarget))} />
            <IconButton icon="trash" size={13} label={`Forget: ${it.text}`} disabled={protectEdit} title={editHint}
              onClick={(e) => beforeLeavingLine(() => forget(it.id, e.currentTarget))} />
          </>
        )}
      </div>
    </li>
  );
}

export function Notebook({ c, s, hold, root }: { c: Controller; s: UiState; hold: boolean; root: RefObject<HTMLElement> }) {
  const [showUsed, setShowUsed] = useState(false);
  const focusAfter = useRef<
    | { kind: "forget"; from: HTMLButtonElement; neighbors: Element[]; done: boolean }
    | { kind: "move"; from: HTMLButtonElement; id: string; struck: boolean; done: boolean }
  >();
  const [, reconsiderFocus] = useState(0);
  useLayoutEffect(() => {
    const doc = root.current?.ownerDocument;
    const moved = (event: FocusEvent) => {
      if (event.target !== focusAfter.current?.from) focusAfter.current = undefined;
    };
    doc?.addEventListener("focusin", moved);
    return () => { focusAfter.current = undefined; doc?.removeEventListener("focusin", moved); };
  }, []);
  useLayoutEffect(() => {
    const pending = focusAfter.current;
    if (!pending) return;
    if (pending.kind === "move") {
      if (!pending.done) return;
      focusAfter.current = undefined;
      const doc = pending.from.ownerDocument;
      // A positive receipt alone is not a move. Focus only the same line in its newly committed list.
      if (pending.from.isConnected || doc.activeElement !== doc.body) return;
      const target = [...(root.current?.querySelectorAll<HTMLElement>(".nb-line[data-notebook-id]") ?? [])]
        .find((row) => row.dataset.notebookId === pending.id && row.classList.contains("struck") === pending.struck);
      target?.focus();
      return;
    }
    if (pending.from.isConnected) {
      if (pending.done) focusAfter.current = undefined;
      return;
    }
    focusAfter.current = undefined;
    const doc = pending.from.ownerDocument;
    if (doc.activeElement !== doc.body && doc.activeElement !== pending.from) return;
    // Land on the neighboring line itself, not another destructive button. With no neighbor, stay on the Notebook tab.
    const target = pending.neighbors.find((line): line is HTMLElement => line instanceof HTMLElement && line.isConnected)
      ?? root.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    target?.focus();
  });
  const forget: ForgetLine = (id, trigger) => {
    const row = trigger instanceof HTMLButtonElement ? trigger.closest(".nb-line") : null;
    if (!(trigger instanceof HTMLButtonElement) || trigger.ownerDocument.activeElement !== trigger || !row) {
      void c.forgetMemory(id);
      return;
    }
    const neighbors = [row.nextElementSibling, row.previousElementSibling].filter((line): line is Element => line !== null);
    const pending = { kind: "forget" as const, from: trigger, neighbors, done: false };
    focusAfter.current = pending;
    void c.forgetMemory(id).finally(() => {
      if (focusAfter.current !== pending) return;
      pending.done = true;
      reconsiderFocus((n) => n + 1);
    });
  };

  const move: MoveLine = (id, struck, trigger) => {
    if (!(trigger instanceof HTMLButtonElement) || trigger.ownerDocument.activeElement !== trigger) {
      void c.strikeMemory(id, struck);
      return;
    }
    const pending = { kind: "move" as const, from: trigger, id, struck, done: false };
    focusAfter.current = pending;
    void c.strikeMemory(id, struck).then((confirmed) => {
      if (focusAfter.current !== pending) return;
      if (!confirmed) { focusAfter.current = undefined; return; }
      pending.done = true;
      reconsiderFocus((n) => n + 1);
    }, () => { if (focusAfter.current === pending) focusAfter.current = undefined; });
  };

  const page = notebookPage(s.memory.items, hold);
  const usedIds = lastAnswerUsed(s.conv, s.runs);
  const used = new Set(showUsed ? usedIds ?? [] : []);
  const usedHere = page.lines.filter((i) => used.has(i.id)).length;
  const usedStatus = !s.conv?.lastRunId ? "No latest run to check."
    : !usedIds ? "Memory details for the latest run aren’t available."
    : usedIds.length === 0 ? "No Notebook lines were listed for the latest run."
    : !showUsed ? ""
    : usedHere ? `${usedHere} of these lines were used.` : "None of these lines were used.";
  return (
    <section class="nb" aria-label="Notebook" ref={root}>
      <div class="nb-tools">
        <button type="button" class="pick" aria-pressed={showUsed} disabled={!usedIds} onClick={() => setShowUsed(!showUsed)}>
          <Icon name="eye" size={11} />Show what the last answer used
        </button>
        <span class="muted nb-count" role="status">
          {usedStatus}
        </span>
      </div>
      {page.waiting.length > 0 && (
        <section aria-label="Waiting for you" class="nb-section">
          <div class="menu-head">Waiting for you · {page.waiting.length}</div>
          <div class="muted nb-note">Not used until you keep them. Their words came from a page, a file or another tool, or read like an instruction.</div>
          <ul class="nb-list">{page.waiting.map((w) => <Line key={w.item.id} c={c} s={s} it={w.item} forget={forget} move={move} used={false} waiting={w.why} />)}</ul>
        </section>
      )}
      <section aria-label="What the agent knows" class="nb-section">
        <div class="menu-head">What I know about you</div>
        {page.lines.length ? (
          <ul class="nb-list">{page.lines.map((i) => <Line key={i.id} c={c} s={s} it={i} forget={forget} move={move} used={used.has(i.id)} />)}</ul>
        ) : (
          <Empty icon="note" title="The notebook is empty" sub="Tell the agent “remember that I prefer…”, or add a line under Items." />
        )}
      </section>
      {page.struck.length > 0 && (
        <section aria-label="Struck out" class="nb-section">
          <div class="menu-head">Struck out · {page.struck.length}</div>
          <div class="muted nb-note">Still here for you to read. The agent does not use them.</div>
          <ul class="nb-list">{page.struck.map((i) => <Line key={i.id} c={c} s={s} it={i} forget={forget} move={move} used={false} />)}</ul>
        </section>
      )}
    </section>
  );
}
