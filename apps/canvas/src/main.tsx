import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { startChoices } from "./deviceChoices";
import { OVERVIEW_KEY } from "./Overview";
import { NOTES_SHOWN_KEY } from "./speakerNotes";
import { STICKY_COLOUR_KEY } from "./stickyColour";
import { watchSeams } from "./seams";
import { watchPointParts } from "./pointParts";
import { watchCarry } from "./useCarry";
import "./styles.css";
import "./boardMotion.css";

watchCarry(mini);
const root = document.getElementById("app")!;
mini.ready().then(
  () => { void startChoices(mini.kv, [STICKY_COLOUR_KEY, OVERVIEW_KEY, NOTES_SHOWN_KEY]); render(<App />, root); watchSeams(); watchPointParts(); },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = e instanceof Error ? e.message : String(e); root.append(p); },
);
