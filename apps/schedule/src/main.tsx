import { watchContactPick, watchOpenLinks, watchMakeApp, watchProjectHere, watchProjectPick } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { watchGravity } from "./gravitySoon";
import { watchOthers } from "./useOtherPlaces";
import { JOIN_ACTION, joinAndSay } from "./joinAction";
import { CHANGE_ACTION, REMOVE_ACTION, addedWayBack, beforeStore, runChange, runRemove } from "./askedChange";
import { CREATE_ACTION, UNDO_ACTION, aboutRefused, addTyped, fromRefused, isPerson, runCreate, runUndo, takeBackTyped, withWayBack, type Say } from "./askedEvent";
import { labelMade, mayTellLabels } from "./labelAction";
import { DAY_SAVE_ACTION, runSave } from "./daySave";
import { FREE_ACTION, RESTORE_ACTION, runFree, runRestore } from "./freeForApp";
import { TypedLine, UNDO, addedWords } from "./typedAsk";
import { remindNote } from "./typeEvent";
import { POINT_ADD, POINT_UNDO, runAddPoint, runTakePoint } from "./sharePoint";
import { TEMPLATES_KEY } from "./templates";
import { TemplateAsk, withTemplate } from "./templateAsk";
import { TYPE_ACTION } from "./typedLine";
import { localeHour12, localeWeekStart } from "./locale";
import { watchReminderJoin } from "./reminderJoin";
import { watchCardNotes } from "./aroundPress";
import { watchCardReady } from "./readyPress";
import { watchCardFocus } from "./focusCard";
import "./styles.css";
import "./year.css";
import "./labels.css";

const root = document.getElementById("app")!;
// Gravity (labs): the shell's word on the switch, heard before the first render so the one sent right after `init` is not
// missed, for telling it what the events on now or soon link to (gravitySoon.ts).
watchGravity();
// Open links together (labs): the same, for the links in an event's notes (openTogether.ts).
watchOpenLinks(mini);
// Whether to offer "Make an app from this…" on an event (useMakeAppThis.ts), heard before the first render for the same reason.
watchMakeApp(mini);
// Your events from other workspaces (labs): the switch and what the shell found, heard as early (useOtherPlaces.ts).
watchOthers();
// "Choose from People" beside a box for names: whether Mini offers it, heard as early.
watchContactPick(mini);
// Events in projects (labs): whether "Add to project…" may be offered, and which events the project in the sidebar has.
watchProjectPick(mini);
watchProjectHere(mini);
// "Join meeting" (joinAction.ts): registered here, not in App, so it is there when the first command arrives; it waits for the
// open schedule to be ready (a press right after Mini opens Schedule can come first). A refusal is also said as a failure toast (it did not work), since the
// sidebar and the Dashboard show nothing of the answer.
mini.handle(JOIN_ACTION, (input: unknown) => joinAndSay(input, (text) => mini.ui.toastError(text)));
// "Add an event" from Chat (askedEvent.ts): registered here for the same reason. It answers in words Chat can say, so nothing more is shown.
// Who asks is what the host says, never what the input says: an app may say which of its own tasks an event is for, and take that event back.
mini.handle(CREATE_ACTION, async (input: unknown, ctx) => {
  const message = aboutRefused(input, ctx.actor) ?? fromRefused(input, ctx.actor);
  if (message) return { created: false, message };
  // A label is the person's own: only they, or an assistant at work for them, add an event with one.
  const label = mayTellLabels({ actor: ctx.actor, task: ctx.task }) ? (input as { label?: unknown } | null)?.label : undefined;
  // Made from one of the person's templates (templateAsk.ts), when the ask names one.
  const asked = await withTemplate(input, { ...ctx, settings: mini.settings }, () => mini.cap<{ value?: unknown }>("storage.kv", "get", { key: TEMPLATES_KEY }).then((r) => r?.value));
  if (asked !== input && !(asked instanceof TemplateAsk)) return { created: false, message: (asked as { message: string }).message };
  return runCreate(asked).then((made) => labelMade(made, label, mini.kv, crypto.randomUUID())).then((made) => (isPerson(ctx.actor, ctx.task) ? withWayBack(made) : ctx.actor?.kind === "app" && !ctx.task ? made : addedWayBack(made, beforeStore(mini.kv))));
});
// A point for a team event's shared list from Board or Check-ins, and taking it back (sharePoint.ts).
mini.handle(POINT_ADD, (input: unknown, ctx) => runAddPoint(input, ctx.actor, ctx.task));
mini.handle(POINT_UNDO, (input: unknown, ctx) => runTakePoint(input, ctx.actor, ctx.task));
mini.handle(UNDO_ACTION, (input: unknown, ctx) => runUndo(input, ctx.actor, undefined, undefined, ctx.task));
// Moving one of the person's own events, or taking it off (askedChange.ts).
mini.handle(CHANGE_ACTION, (input: unknown, ctx) => {
  const message = fromRefused(input, ctx.actor);
  return message ? { changed: false, message } : runChange(input, ctx.actor, ctx.task);
});
mini.handle(REMOVE_ACTION, (input: unknown, ctx) => runRemove(input, ctx.actor, ctx.task));
// A day plan the Agent worked out (dayPlan.ts), once the person agreed to it.
mini.handle(DAY_SAVE_ACTION, (input: unknown) => runSave(input));
// Board frees the time of a task that is done, and puts it back (freeForApp.ts).
mini.handle(FREE_ACTION, (input: unknown, ctx) => runFree(input, ctx.actor, ctx.task));
mini.handle(RESTORE_ACTION, (input: unknown, ctx) => runRestore(input, ctx.actor, ctx.task));
// A line typed in the Up next widget (typedAsk.ts), and the Undo of the notice that says what was added.
const say: Say = (text, undo) => mini.ui.toast(text, undo ? UNDO : undefined);
mini.handle(TYPE_ACTION, (input: unknown, ctx) => {
  const line = (input as { line?: unknown } | null)?.line;
  return addTyped(new TypedLine(typeof line === "string" ? line : "", localeWeekStart()), (e, others) => `${addedWords(e, Date.now(), localeHour12(), others)} ${typeof line === "string" ? remindNote(line) : ""}`.trim(), say)
    .then((made) => (isPerson(ctx.actor, ctx.task) ? withWayBack(made, true) : made));
});
mini.on("command", (cmd: { name: string; args?: unknown }) => {
  if (cmd?.name === "toast.action" && (cmd.args as { action?: unknown } | undefined)?.action === UNDO) void takeBackTyped(say);
});
// The Join button on the reminder card (reminderJoin.ts): the same join, with a refusal said the same way.
watchReminderJoin(mini, (text) => mini.ui.toastError(text));
// Its Notes button, and Review on the card after a meeting (aroundPress.ts).
watchCardNotes(mini, (text) => mini.ui.toastError(text));
// And the button that opens what was wanted ready (readyPress.ts, Labs).
watchCardReady(mini, (text, wrong) => { if (wrong) mini.ui.toastError(text); else mini.ui.toast(text); });
// And "Start focus" for a block of a day plan (focusCard.ts).
watchCardFocus(mini, (text, wrong) => { if (wrong) mini.ui.toastError(text); else mini.ui.toast(text); });
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = e instanceof Error ? e.message : String(e); root.append(p); },
);
