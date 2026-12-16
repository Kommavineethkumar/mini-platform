import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { watchGravity } from "./gravitySoon";
import { JOIN_ACTION, joinAndSay } from "./joinAction";
import { watchReminderJoin } from "./reminderJoin";
import "./styles.css";

const root = document.getElementById("app")!;
// Gravity (labs): the shell's word on the switch, heard before the first render so the one sent right after `init` is not
// missed, for telling it what the events on now or soon link to (gravitySoon.ts).
watchGravity();
// "Join meeting" (joinAction.ts): registered here, not in App, so it is there when the first command arrives; it waits for the
// open schedule to be ready (a press right after Mini opens Schedule can come first). A refusal is also said as a failure toast (it did not work), since the
// sidebar and the Dashboard show nothing of the answer.
mini.handle(JOIN_ACTION, (input: unknown) => joinAndSay(input, (text) => mini.ui.toastError(text)));
// The Join button on the reminder card (reminderJoin.ts): the same join, with a refusal said the same way.
watchReminderJoin(mini, (text) => mini.ui.toastError(text));
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = e instanceof Error ? e.message : String(e); root.append(p); },
);
