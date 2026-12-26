// Baton (labs, core setting `labs.baton`; src/baton.ts): the person holds the pen while they type. An edit the Agent
// makes to the note open here (stamped by the worker as an agent's) is held instead of landing under their cursor: the
// person's text goes back into the note (the Agent's version stays in History), and once they stop typing for a moment,
// or press the marker, the held edits are rebased onto what they wrote and listed to take or drop. Only notes on this
// device: a team note settles a second writer through the room's conflict notice instead.
//
// Two hooks, because the save queue and opening a note (App.tsx) need the baton's state before the baton's wiring can be
// given the save queue: `useBatonState` first, `useBaton` where the wiring's effects belong among App's.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { KEY_PREFIX, view, type Note, type NoteView } from "../core";
import { BATON_PAUSE_MS, createBaton, heldFrom, heldKey, heldTexts, holdMore, likelyBase, markerWords, packHeld, rebase as batonRebase, setAsideWords, takeAllClean, takeItem, unpackHeld, withoutIds, type HeldEdit, type Holder, type Rebased } from "../baton";
import { batonLab } from "../batonLab";
import type { Announce, NotesRefs, Sel } from "../ui/types";

/** The baton's state and refs, and the two things the save queue and opening a note do to it (`batonSaved`, `batonClear`). */
export function useBatonState(announce: Announce) {
  /** Baton (labs; src/baton.ts): the open note as this pane last saved or read it, and the Agent's last write to it seen here. */
  const batonBase = useRef<{ id: string; saved: string; agentLast: string | null } | null>(null);
  const batonSaved = (id: string, text: string) => { if (batonBase.current?.id === id) batonBase.current.saved = text; else batonBase.current = { id, saved: text, agentLast: null }; };
  const [batonOn, setBatonOn] = useState(batonLab.on);
  const batonOnRef = useRef(batonOn); batonOnRef.current = batonOn;
  const baton = useRef(createBaton());
  const [holder, setHolder] = useState<Holder>("you");
  const [held, paintHeld] = useState<HeldEdit[]>([]);
  const heldRef = useRef(held);
  /** The note whose kept list this pane has read back successfully: before that, writing could discard waiting edits. */
  const batonLoaded = useRef<string | null>(null);
  /** The exact waiting batch a keep has acknowledged, including all its edits. */
  const batonConfirmed = useRef<readonly HeldEdit[] | null>(null);
  const batonKeeping = useRef<Promise<void>>(Promise.resolve());
  const [batonReview, setBatonReview] = useState(false);
  /** The last take, for one Undo while the note still reads as it left it. */
  const [batonUndo, setBatonUndo] = useState<{ before: string; after: string; edits: HeldEdit[] } | null>(null);
  const batonPause = useRef<number>();
  const batonIds = useRef(0);
  /** Ids stay unique across reloads: a kept list's ids came from an earlier pane. */
  const batonTag = useRef(Date.now().toString(36));
  function batonClear() {
    // Edits that were waiting are not taken and not lost (History has the Agent's text), and the person hears so.
    if (heldRef.current.length) {
      const said = batonConfirmed.current === heldRef.current
        ? setAsideWords(heldRef.current.length)
        : "The Agent's edits were not put in. Notes could not confirm that all waiting edits were kept. The Agent's text is still in History.";
      mini.ui.toast(said); announce(said);
    }
    heldRef.current = []; paintHeld([]); setBatonReview(false); setBatonUndo(null); batonLoaded.current = null; batonConfirmed.current = null;
    baton.current.reset(); setHolder("you");
    window.clearTimeout(batonPause.current);
  }
  const batonActs = useRef({ check: async () => {}, load: async () => {} });
  return { batonBase, batonSaved, batonOn, setBatonOn, batonOnRef, baton, holder, setHolder, held, paintHeld, heldRef, batonLoaded, batonConfirmed, batonKeeping, batonReview, setBatonReview, batonUndo, setBatonUndo, batonPause, batonIds, batonTag, batonClear, batonActs };
}
export type BatonState = ReturnType<typeof useBatonState>;

/** The wiring: hold the Agent's writes to the open note, keep them beside it, and take, drop or undo them. */
export function useBaton(
  { batonBase, batonOn, setBatonOn, batonOnRef, baton, holder, setHolder, held, paintHeld, heldRef, batonLoaded, batonConfirmed, batonKeeping, batonReview, setBatonReview, batonUndo, setBatonUndo, batonPause, batonIds, batonTag, batonClear, batonActs }: BatonState,
  { selRef, draftRef, workspace, store, readOnlyRef, conflictRef, deletingRef, pending, saving, timer }: NotesRefs,
  { sel, draft, team, readOnly, runSave, flush, onInput, upsert, setDraft, announce }: {
    sel: Sel; draft: string; team: boolean; readOnly: boolean;
    runSave: () => Promise<boolean>; flush: () => Promise<boolean>; onInput: (text: string) => void;
    upsert: (n: NoteView) => void; setDraft: (text: string) => void; announce: Announce;
  },
) {
  // The shell's switch arrives right after `init`, which can be between the first render and this effect: read it again
  // on subscribing, or a note opened (or reloaded) with the lab on would never hold anything.
  const handoffEpoch = useRef(0);
  useEffect(() => {
    setBatonOn(batonLab.on);
    const off = batonLab.subscribe((on) => {
      // Off retires a pending handoff even if Off and On share one render.
      if (!on) handoffEpoch.current++;
      setBatonOn(on);
    });
    return () => { off(); handoffEpoch.current++; };
  }, []);
  /** Keep the held list beside the open note on this device, or remove it once nothing waits. Writes go one after another. */
  const batonKeep = (next: readonly HeldEdit[]) => {
    const id = batonBase.current?.id;
    if (!id || batonLoaded.current !== id || store.current !== api || team) return;
    const ws = workspace.current, account = mini.context?.account, visit = selRef.current;
    const kept = packHeld(next, batonBase.current?.agentLast ?? null);
    batonConfirmed.current = null;
    batonKeeping.current = batonKeeping.current.then(async () => {
      try {
        if (kept) await mini.kv.set(heldKey(id), kept, ws); else await mini.kv.delete(heldKey(id), ws);
        // Packing may omit older edits. Never tell the person they all wait unless this exact batch was acknowledged.
        if (kept?.edits.length === next.length && heldRef.current === next && selRef.current === visit &&
            ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account) batonConfirmed.current = next;
      } catch { /* not confirmed for a reload; the Agent's text is still in History */ }
    });
  };
  const setHeld = (next: HeldEdit[]) => { heldRef.current = next; paintHeld(next); batonKeep(next); };
  const batonHere = (): boolean => {
    const open = selRef.current;
    return batonOnRef.current && store.current === api && !team && open.kind === "note" && !readOnlyRef.current && !conflictRef.current && deletingRef.current?.id !== open.id;
  };
  const holdingVisit = (open: Sel) => {
    const ws = workspace.current, account = mini.context?.account, epoch = handoffEpoch.current;
    return () => epoch === handoffEpoch.current && batonLab.on && selRef.current === open &&
      ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account && batonHere();
  };
  /** The person typed: they hold the pen, and the review folds back into the marker until they stop for a moment. */
  const batonTyped = () => {
    if (!batonOnRef.current) return;
    if (baton.current.holder !== "you") { baton.current.typed(); setHolder("you"); announce("You have the pen again."); }
    else baton.current.typed();
    if (heldRef.current.length) setBatonReview(false);
    batonAfterPause();
  };
  /** Once the person has stopped typing for a moment, show what is held. */
  const batonAfterPause = () => {
    window.clearTimeout(batonPause.current);
    batonPause.current = window.setTimeout(() => { if (heldRef.current.length && !baton.current.typing()) setBatonReview(true); }, BATON_PAUSE_MS);
  };
  /** Read back what this pane held for the open note before a reload (or before the note was left), and show it. */
  batonActs.current.load = async () => {
    const open = selRef.current;
    if (!batonHere() || open.kind !== "note" || batonLoaded.current === open.id) return;
    const ws = workspace.current, id = open.id, current = holdingVisit(open);
    if (!current()) return;
    let v: unknown;
    try { v = await mini.kv.get(heldKey(id), ws); } catch { return; }
    if (!current() || batonLoaded.current === id) return;
    const got = unpackHeld(v);
    // An unreadable list is not empty. Keep any fresh items in memory and retry on the usual focus or change check.
    if (v != null && !got) return;
    if (batonBase.current?.id !== id) batonBase.current = { id, saved: draftRef.current, agentLast: null };
    batonLoaded.current = id;
    if (!got?.held.length) { if (heldRef.current.length) batonKeep(heldRef.current); return; }
    if (batonBase.current.agentLast === null) batonBase.current.agentLast = got.agentLast;
    // An Agent write held while this was being read joins the kept ones, newest last.
    const fresh = heldRef.current.filter((h) => !got.held.some((k) => k.id === h.id));
    setHeld(holdMore(got.held, fresh));
    announce(`${markerWords(heldRef.current.length)}.`);
    if (!baton.current.typing()) setBatonReview(true); else batonAfterPause();
  };
  batonActs.current.check = async () => {
    if (!batonHere()) return;
    const open = selRef.current;
    if (open.kind !== "note") return;
    const ws = workspace.current, id = open.id, current = holdingVisit(open);
    if (!current()) return;
    // Try the kept list first, so a fresh edit can join it. If it could not be read, hold in memory without writing it.
    if (batonLoaded.current !== id) await batonActs.current.load();
    if (!current()) return;
    let n: Note | undefined;
    try { n = await mini.kv.get<Note>(KEY_PREFIX + id, ws); } catch { return; }
    if (!current() || !n || typeof n.text !== "string" || n.trashedAt !== undefined) return;
    if (batonBase.current?.id !== id) batonBase.current = { id, saved: draftRef.current, agentLast: null };
    const base = batonBase.current;
    const text = n.text;
    // Only an agent's write that this pane has not seen yet; the pane's own saves come back here too.
    if (n.editedBy !== "agent" || text === base.saved || text === draftRef.current) return;
    if (text === base.agentLast) {
      // The same write again (a retry): nothing new to hold, but the note goes back to the person's text while they hold the pen.
      if (baton.current.holder === "you") { pending.current = draftRef.current; window.clearTimeout(timer.current); void runSave(); }
      return;
    }
    const before = likelyBase(base.agentLast === null ? [base.saved] : [base.saved, base.agentLast], text);
    base.agentLast = text;
    if (baton.current.straightIn(draftRef.current === base.saved && pending.current === null && !saving.current)) {
      // The Agent has the pen and the note shows what was saved: its edit goes straight in, as it is already stored.
      base.saved = text; draftRef.current = text; setDraft(text);
      upsert(view(n));
      announce("The Agent changed this note.");
      return;
    }
    setHeld(holdMore(heldRef.current, heldFrom(before, text, () => `b${batonTag.current}_${++batonIds.current}`)));
    // Held, not applied: the person's text goes back into the note now. The Agent's version is kept in History by the worker.
    pending.current = draftRef.current; window.clearTimeout(timer.current); void runSave();
    announce(`${markerWords(heldRef.current.length)}.`);
    if (!baton.current.typing()) setBatonReview(true); else batonAfterPause();
  };
  useEffect(() => {
    if (!batonOn) { batonClear(); return; }
    const off = mini.on("storage.changed", (e) => {
      const open = selRef.current;
      if ((e.appId !== undefined && e.appId !== "dev.mini.notes") || e.workspace !== workspace.current || open.kind !== "note" || e.key !== KEY_PREFIX + open.id) return;
      void batonActs.current.check();
    });
    const onFocus = () => { void batonActs.current.check(); };
    window.addEventListener("focus", onFocus);
    void batonActs.current.check();
    return () => { off(); window.removeEventListener("focus", onFocus); window.clearTimeout(batonPause.current); };
  }, [batonOn]);
  const batonNote = sel.kind === "note" ? sel.id : null;
  useEffect(() => { if (batonOn && batonNote) void batonActs.current.load(); }, [batonOn, batonNote]);
  const batonItems = useMemo<Rebased[]>(() => {
    if (!batonOn || !held.length || !batonReview) return [];
    return batonRebase(held, draft).items;
  }, [batonOn, held, draft, batonReview]);
  // An edit the note already says (the person wrote the same) is no longer waiting.
  useEffect(() => {
    if (!batonOn || !held.length || !batonReview) return;
    const { already } = batonRebase(held, draft);
    if (already.length) setHeld(withoutIds(heldRef.current, already));
  }, [batonOn, held, draft, batonReview]);
  useEffect(() => { if (batonReview && !held.length) { setBatonReview(false); announce("Nothing from the Agent is waiting."); } }, [held, batonReview]);
  /** Put `next` into the note through the same path as typing, and keep the take for Undo. */
  const batonWrite = (next: string, edits: HeldEdit[], said: string) => {
    const before = draftRef.current;
    setHeld(withoutIds(heldRef.current, edits.map((e) => e.id)));
    draftRef.current = next; onInput(next);
    setBatonUndo({ before, after: next, edits });
    announce(said);
  };
  const batonTake = (item: Rebased, said: string) => {
    if (!batonHere()) return;
    const next = takeItem(draftRef.current, item);
    const edit = heldRef.current.find((h) => h.id === item.id);
    if (next === null || !edit) { announce("The note changed since. Look at the list again."); return; }
    batonWrite(next, [edit], said);
  };
  const currentBatonBatch = () => {
    if (!batonHere()) return false;
    if (heldRef.current === held && draftRef.current === draft) return true;
    announce("The note or waiting edits changed. Review the list again.");
    return false;
  };
  const batonTakeAll = () => {
    if (!currentBatonBatch()) return;
    const { text, taken } = takeAllClean(held, draft);
    if (!taken.length) return;
    batonWrite(text, heldRef.current.filter((h) => taken.includes(h.id)), `Took ${taken.length} of the Agent's edits.`);
  };
  const batonDrop = (ids: string[], said: string) => { setHeld(withoutIds(heldRef.current, ids)); setBatonUndo(null); announce(said); };
  const batonUndoTake = () => {
    const u = batonUndo;
    if (!u || !batonHere() || draftRef.current !== u.after) { setBatonUndo(null); return; }
    setBatonUndo(null);
    setHeld(holdMore(u.edits, heldRef.current));
    draftRef.current = u.before; onInput(u.before);
    announce("Put the note back as it was.");
  };
  const batonHand = async () => {
    if (!batonLab.on || !batonHere()) return;
    const epoch = handoffEpoch.current, note = selRef.current, ws = workspace.current;
    const context = mini.context;
    const account = context?.account, contextWorkspace = context?.workspace;
    // The save remains valid when this request is retired; only the handoff belongs to the old visit.
    if (!await flush() || epoch !== handoffEpoch.current || selRef.current !== note || workspace.current !== ws ||
      mini.context?.account !== account || mini.context?.workspace !== contextWorkspace || !batonLab.on || !batonHere()) return;
    baton.current.handToAgent(); setHolder("agent");
    announce("The Agent has the pen. Its edits go straight into this note until you type.");
  };
  const batonTakeBack = () => { baton.current.takeBack(); setHolder("you"); announce("You have the pen again."); };
  const batonShown = batonOn && sel.kind === "note" && store.current === api && !team && !readOnly;
  // Baton (labs): a version that is an Agent's write still held here says so ("held, from the Agent").
  const heldNamed = useMemo(() => (batonOn ? heldTexts(held) : undefined), [batonOn, held]);
  return { batonShown, holder, held, batonReview, setBatonReview, batonUndo, batonItems, heldNamed, batonTyped, batonTake, batonTakeAll, batonDrop, currentBatonBatch, batonUndoTake, batonHand, batonTakeBack };
}
export type Baton = ReturnType<typeof useBaton>;
