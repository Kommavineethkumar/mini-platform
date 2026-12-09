import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { watchSeams } from "./seams";
import "./styles.css";

const root = document.getElementById("app")!;
mini.ready().then(
  () => { render(<App />, root); watchSeams(); },
  (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = (e as Error).message; root.append(p); },
);
