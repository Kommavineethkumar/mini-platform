import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./core";
import { listenForCard } from "./remindCard";
import "@mini/kit/src/parts/homeApp.css";
import "./styles.css";
const root = document.getElementById("app")!;
listenForCard();
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
