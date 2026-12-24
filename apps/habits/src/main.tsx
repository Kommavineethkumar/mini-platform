import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import "./styles.css";
import { explain } from "./useHabits";

const root = document.getElementById("app") as HTMLElement;
mini.ready().then(
  () => render(<App />, root),
  (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.replaceChildren(p); },
);
