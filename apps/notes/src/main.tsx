import { watchMakeApp, watchOpenLinks, watchProjectHere, watchTypingUndo } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./api";
import { watchSeams } from "./seams";
import { watchPointParts } from "./pointParts";
import { watchBaton } from "./batonLab";
import { watchKin } from "./kinLinks";
import { watchStain } from "./stainMarks";
import { watchGravity } from "./gravityFront";
import { watchPremended } from "./premended";
import { CaptureView } from "./capture/CaptureView";
import { ALL_NOTES_ROW } from "./openRow";
import { ABOUT_VIEW, AboutPanel } from "./about/AboutPanel";
import { BesideView } from "./beside/BesideView";
import { BESIDE_VIEW } from "./beside/port";
import "./styles.css";

/**
 * The capture sheet has no notes to open, and what is typed in it must stay. When it is the only Notes view on screen, a press on a
 * note's row (or the plus) is asked of it: it has Mini open Notes itself in a view of its own.
 */
const rowsElsewhere = () => {
  try {
    mini.sidebar?.on("activate", ({ id }) => ({ another: id === ALL_NOTES_ROW.id ? {} : { noteId: id } }));
    mini.sidebar?.on("create", () => ({ another: { fresh: true } }));
  } catch { /* an older shell */ }
};

const root = document.getElementById("app")!;
// Baton (labs): listen for the shell's switch before the first render, so the one sent right after `init` is not missed.
watchBaton();
// Kin (labs): the shell's word on the switch, for links followed in a pinned note (kinLinks.ts).
watchKin();
// Stain (labs): the shell's word on the values the Agent wrote here from web pages, marked in the open note (stainMarks.ts).
watchStain();
// Gravity (labs): the shell's word on the switch, for telling it what the open note links to (gravityFront.ts).
watchGravity();
// Open links together (labs): the shell's word on the switch, for the row in a note's More menu (openTogether.ts).
watchOpenLinks(mini);
// Projects (labs): the project the person is in, for its notes first in the list (@mini/kit projectHere.ts).
watchProjectHere(mini);
// Pre-mended (labs): the shell's word on the switch, for a failed save's three-part card (premended.ts).
watchPremended(mini);
// Make an app from this (labs): the shell's word on the switch, for the row in a note's More menu (makeAppThis.ts).
watchMakeApp(mini);
watchTypingUndo();
mini.ready().then(
  () => {
    // "Save to Notes": the capture sheet is its own small view (manifest view `capture`), with none of the Notes workspace around it.
    if (mini.view?.id === "capture") { rowsElsewhere(); render(<CaptureView />, root); return; }
    // "Kept about this" (view `about`): the panel beside another app, not the notes workspace.
    if (mini.view?.id === ABOUT_VIEW) { render(<AboutPanel />, root); return; }
    // "Take notes beside this" (view `beside`): Notes with a strip that says which note the page's or PDF's words go to.
    render(mini.view?.id === BESIDE_VIEW ? <BesideView /> : <App />, root); watchSeams(); watchPointParts();
  },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
