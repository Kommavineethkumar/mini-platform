import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { explain } from "./api";
import { App } from "./ui/App";
import "./styles.css";

const root = document.getElementById("app") ?? document.body;
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.replaceChildren(Object.assign(document.createElement("p"), { className: "boot-error", textContent: explain(e) })); },
);
