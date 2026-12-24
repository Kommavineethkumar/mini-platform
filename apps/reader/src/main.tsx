import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./api";
import { watchGravity } from "./placeLight";
import "./styles.css";
import "./labs/labs.css";

// Gravity (labs): the shell's word on the switch, for lighting what a pinned PDF's place pointed at on going back (placeLight.ts).
watchGravity(mini);

const root = document.getElementById("app")!;
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = explain(e); root.className = "boot-error"; },
);
