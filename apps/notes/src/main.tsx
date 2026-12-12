import "@mini/kit";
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
import "./styles.css";

const root = document.getElementById("app")!;
// Baton (labs): listen for the shell's switch before the first render, so the one sent right after `init` is not missed.
watchBaton();
// Kin (labs): the shell's word on the switch, for links followed in a pinned note (kinLinks.ts).
watchKin();
// Stain (labs): the shell's word on the values the Agent wrote here from web pages, marked in the open note (stainMarks.ts).
watchStain();
// Gravity (labs): the shell's word on the switch, for telling it what the open note links to (gravityFront.ts).
watchGravity();
// Pre-mended (labs): the shell's word on the switch, for a failed save's three-part card (premended.ts).
watchPremended(mini);
mini.ready().then(
  () => { render(<App />, root); watchSeams(); watchPointParts(); },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
