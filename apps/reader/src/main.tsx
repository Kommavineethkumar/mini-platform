import { watchMakeApp, watchProjectHere } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./api";
import { watchGravity } from "./placeLight";
import "./styles.css";
import "./labs/labs.css";

// Gravity (labs): the shell's word on the switch, for lighting what a pinned PDF's place pointed at on going back (placeLight.ts).
watchGravity(mini);
// Projects (labs): the project the person is in, for its PDFs first where reading goes on (@mini/kit projectHere.ts).
watchProjectHere(mini);
// Make an app from this (labs): whether More offers it (@mini/kit makeApp.ts).
watchMakeApp(mini);

const root = document.getElementById("app")!;
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = explain(e); root.className = "boot-error"; },
);
