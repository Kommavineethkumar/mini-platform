import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./api";
import { watchPremended } from "./premended";
import "./styles.css";

const root = document.getElementById("app")!;
// Pre-mended (labs): the shell's word on the switch, for a failed save's three-part card (premended.ts). Listen before the
// handshake, so the first word after ready is heard.
watchPremended(mini);
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = explain(e); root.className = "boot-error"; },
);
