import { watchProjectDesk, watchProjectHere } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import "./parts/parts.css";
import { watchSeams } from "./seams";
import { watchPointParts } from "./pointParts";
import { watchPremended } from "./premended";
import { watchGravity } from "./placeLight";
import { watchStain } from "./stainMarks";
import { watchKinMoves } from "./kinMoves";
import { provideSaved } from "./saved";
import "./styles.css";
import "./grid/grid.css";

const root = document.getElementById("app")!;
// Pre-mended's word from the shell (premended.ts): listen before the handshake, so the first word after ready is heard.
watchPremended(mini);
// Gravity (labs): the shell's word on the switch, for lighting the line a pinned file's place goes back to (placeLight.ts).
watchGravity(mini);
// Stain (labs): the shell's word on which values in the Editor's files the Agent wrote there from web pages (stainMarks.ts).
watchStain(mini);
// Kin (labs): a rename the person made in Files, said by the shell, so makers and Copy links follow the file (kinMoves.ts).
watchKinMoves(mini);
// Projects (labs): the project the person is in, for its files first on the welcome screen (@mini/kit projectHere.ts).
watchProjectHere(mini);
// Projects (labs): which project the person is in, so its open files are kept together (@mini/kit projectDesk.ts).
watchProjectDesk(mini);
mini.ready().then(
  () => { render(<App />, root); watchSeams(); watchPointParts(); provideSaved(); },
  (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = (e as Error).message; root.append(p); },
);
