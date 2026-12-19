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
import { useSlashFind } from "./slashFind";

/** Lines whose wording or source words hold every word of the query (any case). An empty query keeps them all. */
export function matchNotebook<T extends { text: string }>(lines: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...lines];
  return lines.filter((l) => { const t = l.text.toLowerCase(); return words.every((w) => t.includes(w)); });
}

/** The Notebook's recorded note IDs for the exact latest run, if its recorded list is available. */
export function lastAnswerUsed(conv: { lastRunId?: string } | undefined, runs: Record<string, Pick<Run, "memory">>): string[] | undefined {
  const run = conv?.lastRunId ? runs[conv.lastRunId] : undefined;
  return run?.memory?.ids;
}

type ForgetLine = (id: string, trigger: EventTarget | null) => void;

function Line({ c, s, it, used, forget, waiting }: { c: Controller; s: UiState; it: MemoryItem; used: boolean; forget: ForgetLine; waiting?: string }) {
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
    <li class={`nb-line${used ? " used" : ""}${struck ? " struck" : ""}${waiting ? " waiting" : ""}`} data-said={by} tabIndex={-1}>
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
            <Button size="sm" onClick={() => void c.strikeMemory(it.id, false)}>Restore</Button>
            <IconButton icon="trash" size={13} label={`Forget: ${it.text}`} onClick={(e) => forget(it.id, e.currentTarget)} />
          </>
        ) : (
          <>
            {!it.digest && <IconButton icon="edit" size={13} label={`Edit: ${it.text}`} onClick={() => { if (!busy.current && draft.current === undefined) changeEdit(it.text); }} />}
            <IconButton icon="minus" size={13} label={`Strike out: ${it.text}`} disabled={protectEdit} title={editHint}
              onClick={() => beforeLeavingLine(() => void c.strikeMemory(it.id, true))} />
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
  const focusAfterForget = useRef<{ from: HTMLButtonElement; neighbors: Element[]; done: boolean }>();
  const [, reconsiderFocus] = useState(0);
  useLayoutEffect(() => {
    const doc = root.current?.ownerDocument;
    const moved = (event: FocusEvent) => {
      if (event.target !== focusAfterForget.current?.from) focusAfterForget.current = undefined;
    };
    doc?.addEventListener("focusin", moved);
    return () => { focusAfterForget.current = undefined; doc?.removeEventListener("focusin", moved); };
  }, []);
  useLayoutEffect(() => {
    const pending = focusAfterForget.current;
    if (!pending) return;
    if (pending.from.isConnected) {
      if (pending.done) focusAfterForget.current = undefined;
      return;
    }
    focusAfterForget.current = undefined;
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
    const pending = { from: trigger, neighbors, done: false };
    focusAfterForget.current = pending;
    void c.forgetMemory(id).finally(() => {
      if (focusAfterForget.current !== pending) return;
      pending.done = true;
      reconsiderFocus((n) => n + 1);
    });
  };

  const [query, setQuery] = useState("");
  useSlashFind("Find a line in the notebook");
  const full = notebookPage(s.memory.items, hold);
  const page = { waiting: full.waiting.filter((w) => matchNotebook([w.item], query).length), lines: matchNotebook(full.lines, query), struck: matchNotebook(full.struck, query) };
  const total = full.waiting.length + full.lines.length + full.struck.length;
  const found = page.waiting.length + page.lines.length + page.struck.length;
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
      {total > 3 && (
        <div class="nb-find">
          <Field value={query} onInput={setQuery} icon="search" placeholder="Find a line" ariaLabel="Find a line in the notebook"
            trailing={query ? <IconButton icon="x" size={12} label="Clear" onClick={() => setQuery("")} /> : <kbd class="ag-find-kbd" title="Press / to find">/</kbd>} />
          {query.trim() && <span class="muted nb-count" role="status">{found ? `${found} of ${total} lines` : "No lines match."}</span>}
        </div>
      )}
      {page.waiting.length > 0 && (
        <section aria-label="Waiting for you" class="nb-section">
          <div class="menu-head">Waiting for you · {page.waiting.length}</div>
          <div class="muted nb-note">Not used until you keep them. Their words came from a page, a file or another tool, or read like an instruction.</div>
          <ul class="nb-list">{page.waiting.map((w) => <Line key={w.item.id} c={c} s={s} it={w.item} forget={forget} used={false} waiting={w.why} />)}</ul>
        </section>
      )}
      <section aria-label="What the agent knows" class="nb-section">
        <div class="menu-head">What I know about you{page.lines.length ? ` · ${page.lines.length}` : ""}</div>
        {page.lines.length ? (
          <ul class="nb-list">{page.lines.map((i) => <Line key={i.id} c={c} s={s} it={i} forget={forget} used={used.has(i.id)} />)}</ul>
        ) : query.trim() && total ? (
          <div class="muted nb-note">No lines here match “{query.trim()}”. <button type="button" class="ag-look-reset" onClick={() => setQuery("")}>Clear the search</button></div>
        ) : (
          <Empty icon="note" title="The notebook is empty" sub="Tell the agent “remember that I prefer…”, or add a line under Items." />
        )}
      </section>
      {page.struck.length > 0 && (
        <section aria-label="Struck out" class="nb-section">
          <div class="menu-head">Struck out · {page.struck.length}</div>
          <div class="muted nb-note">Still here for you to read. The agent does not use them.</div>
          <ul class="nb-list">{page.struck.map((i) => <Line key={i.id} c={c} s={s} it={i} forget={forget} used={false} />)}</ul>
        </section>
      )}
    </section>
  );
}
