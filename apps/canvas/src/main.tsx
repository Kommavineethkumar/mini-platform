import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { startChoices } from "./deviceChoices";
import { EXPORT_CLEAR_KEY } from "./ExportMenu";
import { INK_KEY } from "./ink/choices";
import { OVERVIEW_KEY } from "./Overview";
import { NOTES_SHOWN_KEY } from "./speakerNotes";
import { LIBRARY_RECENT_KEY } from "./library";
import { STICKY_COLOUR_KEY } from "./stickyColour";
import { LINE_STYLE_KEY } from "./styling";
import { watchSeams } from "./seams";
import { watchPointParts } from "./pointParts";
import { watchProjectBoard } from "./useProjectBoard";
import "./styles.css";
import "./boardMotion.css";

const root = document.getElementById("app")!;
watchProjectBoard(mini);
mini.ready().then(
  () => { void startChoices(mini.kv, [STICKY_COLOUR_KEY, LINE_STYLE_KEY, OVERVIEW_KEY, NOTES_SHOWN_KEY, EXPORT_CLEAR_KEY, INK_KEY, LIBRARY_RECENT_KEY]); render(<App />, root); watchSeams(); watchPointParts(); },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = e instanceof Error ? e.message : String(e); root.append(p); },
);
