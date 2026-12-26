// The note under the chat after going back (ui/GoBack.tsx): what went back, and Undo, until the next message is sent. With the
// Replay lab on it also carries the lab's own notes: a step taken back, what the agent hears, what Trust did with it.
import { ToastStack } from "@mini/kit";
import { useState } from "preact/hooks";
import type { AppStop, AppTakeBackDone } from "../core/replay-to-step-apps";
import { stepUndoHeadline, stepUndoSub } from "../core/replay-step-undo";
import { pendingTell } from "../core/replay-tell";
import { leashHeadline, leashLedgerParams, leashOpenLabel, leashSub } from "../core/replay-leash";
import { PEEK_WORDS } from "../core/replay-peek";
import type { Controller } from "./controller";
import { stopLine } from "./ReplayToStep";
import { undoState, type UndoOutcome } from "./replayModel";
import type { UiState } from "./uiState";
import { shownMasked } from "./numbersShown";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** What went back or was written again, counted as a person would: "3 files and 1 note". */
const things = (labels: readonly string[]) => {
  const notes = labels.filter((l) => /^notes\//.test(l)).length, files = labels.length - notes;
  return [...(files ? [plural(files, "file")] : []), ...(notes ? [plural(notes, "note")] : [])];
};
const list = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** What going back undid through the apps, and what it had to leave: "Undid 2 changes in Notes and Tasks." */
export function rewoundAppsLine(apps: readonly AppTakeBackDone[] | undefined, stopped: AppStop | undefined, refused: readonly AppStop[] = []): string {
  const done = (apps ?? []).filter((a) => !a.unchanged);
  const where = list([...new Set(done.map((a) => a.scope.appName))]);
  const no = [...refused, ...(stopped ? [stopped] : [])].map((s) => `“${s.title}” stays: ${s.why === "pending" ? "it waits for your OK in Requests." : s.reason}`);
  return [...(done.length ? [`Undid ${plural(done.length, "change")} in ${where}.`] : []), ...no].map((l) => `${l} `).join("");
}

/** What undoing a going back did, in one line: the chat, the files written again or left alone, and the changes in apps. */
export function undoneLine(r: UndoOutcome): string {
  if (!r.ok) return r.error;
  const apps = r.apps;
  const m = apps?.undone.length ?? 0;
  const again = [...things(r.files.changed), ...(m ? [plural(m, "change")] : [])];
  return [
    again.length ? `The chat is back, with ${list(again)} as before.` : "The chat is back.",
    ...r.files.skipped.map((x) => `${x.path}: ${x.reason}`), ...r.files.errors,
    ...(apps?.left ?? []).map((l) => `“${l.title}”: ${l.reason}`),
    ...(apps?.stopped ? [stopLine(apps.stopped, "undo")] : []),
  ].join(" ");
}

/** The chat and the last message the person sent in it. */
const lastOf = (conv: UiState["conv"]): string => `${conv?.id ?? ""} ${conv?.items.filter((i) => i.kind === "user").at(-1)?.id ?? ""}`;

/**
 * A kit toast with Undo while the last going back can still be undone (until a message is sent; the record is kept with
 * the chat, so a reload keeps it). Closing it only puts it away: the list in More still has Undo. Once it can no longer be
 * undone the toast says so and why, until the person closes it.
 */
export function GoBackNote({ c, s, lab = true }: { c: Controller; s: UiState; /** The Replay lab is on (default); off, there is only the note about going back. */ lab?: boolean }) {
  // What the last press came to. It is about the chat as it is now, so the next message takes it away.
  const [said, setSaid] = useState<{ id: number; text: string; at: string } | undefined>(undefined);
  const note = said?.at === lastOf(s.conv) ? said : undefined;
  const setNote = (n: { id: number; text: string } | undefined) => setSaid(n && { ...n, at: lastOf(c.state.conv) });
  const st = undoState(s);
  const [putAway, setPutAway] = useState<string>();
  const u = st?.kind === "ready" && st.u.branchId !== putAway ? st.u : undefined;
  // The last step take-back (Take back this step, Rewind files to here, or through an app), kept with the chat: its
  // Undo outlasts closing the world view and a reload, until a message is sent. Only while the lab is on.
  const step = lab ? c.replayStepUndoReady() : undefined;
  // Earlier take-backs since the last message wait below it, newest first; each comes up here once the newer one is undone.
  const earlier = step ? c.replayStepUndoEarlier() : 0;
  // What the next message tells the agent about files and steps taken back (core/replay-tell.ts), shown before it goes so
  // the person knows the agent hears of it. Putting this away only hides it here: the agent is still told.
  const [hidTell, setHidTell] = useState<string | undefined>(undefined);
  const tell = lab ? pendingTell(s.conv) : undefined;
  const hear = tell ? { label: "What the agent hears", run: () => setNote({ id: Date.now(), text: tell }) } : undefined;
  // With an Undo note up, the line rides on it; otherwise it stands alone, behind the others.
  const told = tell && hear && (step || u) ? " Your next message also tells the agent what went back, so it checks again." : "";
  const leash = lab && s.replayLeash && s.replayLeash.convId === s.conv?.id ? s.replayLeash : undefined;
  const leashText = leashHeadline(leash);
  // A switch made from the look at a set-aside branch (ReplayBranchPeek): Switch back while the chat has not moved on.
  const peekBack = lab && typeof c.replayPeekBackReady === "function" ? c.replayPeekBackReady() : undefined;
  const items = [
    ...(tell && hear && !step && !u && tell !== hidTell ? [{
      id: "replay-tell", icon: "info", kind: "neutral" as const,
      text: "Your next message also tells the agent what went back",
      sub: "So it checks again instead of going on from what it saw before.",
      actions: [hear],
    }] : []),
    ...(step ? [{
      id: `replay-step-${step.id}`, icon: "history", kind: "agent" as const,
      text: `${stepUndoHeadline(step)} in turn ${step.turn}`,
      sub: `${stepUndoSub(step, earlier)}${told}`,
      actions: [{ label: "Undo", kind: "primary" as const, run: async () => {
        const line = await c.replayUndoStepFromNote();
        setNote({ id: Date.now(), text: line });
      } }, ...(told && hear ? [hear] : [])],
    }] : []),
    ...(u ? [{
      id: `replay-${u.branchId}`, icon: "history", kind: "agent" as const,
      text: u.text ? `Went back to before “${u.text}”` : "Went back",
      sub: `${u.changed?.length ? `Put back ${list(things(u.changed))}. ` : ""}${rewoundAppsLine(u.apps, u.appsStopped, u.appsRefused)}You can undo this until you send a message.${told && !step ? told : ""}`,
      actions: [{ label: "Undo", kind: "primary" as const, run: async () => {
        const r = await c.undoGoBack();
        setNote({ id: Date.now(), text: undoneLine(r) });
      } }, ...(told && !step && hear ? [hear] : [])],
    }] : []),
    ...(st?.kind === "gone" ? [{
      id: `replay-gone-${st.u.branchId}`, icon: "history", kind: "neutral" as const,
      text: "Going back can't be undone any more",
      sub: st.reason,
    }] : []),
    ...(peekBack ? [{
      id: `replay-peek-back-${peekBack.n}`, icon: "branch", kind: "neutral" as const,
      text: PEEK_WORDS.switched(peekBack.toLabel), sub: PEEK_WORDS.switchSub,
      actions: [{ label: "Switch back", kind: "primary" as const, run: async () => {
        const line = await c.replayPeekSwitchBack();
        setNote({ id: Date.now(), text: line });
      } }],
    }] : []),
    ...(note ? [{ id: `replay-note-${note.id}`, text: note.text, kind: "neutral" as const }] : []),
    // What Trust did with the last take-back: a lasting yes that let a step run without asking now asks again.
    // Its press opens the Trust ledger at the first shortened line, where its rewind shows; it changes nothing in Trust.
    ...(leash && leashText ? [{
      id: `replay-leash-${leash.n}`, icon: "shield", kind: "neutral" as const, text: leashText, sub: leashSub(leash),
      ...(leashLedgerParams(leash) ? { actions: [{ label: leashOpenLabel(leash), run: () => { c.openReplayLeash(); } }] } : {}),
    }] : []),
  ];
  if (!lab && !items.length) return null;
  // Round two hundred and thirty: each line names steps, files and turns with a card or routing number masked.
  const shown = items.map((i) => ({ ...i, text: shownMasked(i.text), ...(i.sub ? { sub: shownMasked(i.sub) } : {}) }));
  return <ToastStack items={shown} label="Going back" center onDismiss={(id) => { if (String(id).startsWith("replay-note-")) setNote(undefined); else if (id === "replay-tell") setHidTell(tell); else if (String(id).startsWith("replay-leash-")) c.dismissReplayLeash(); else if (String(id).startsWith("replay-peek-back-")) c.dismissReplayPeekBack(); else if (String(id).startsWith("replay-step-")) void c.replayForgetStepUndo(); else if (u && id === `replay-${u.branchId}`) setPutAway(u.branchId); else void c.forgetRewind(); }} />;
}
