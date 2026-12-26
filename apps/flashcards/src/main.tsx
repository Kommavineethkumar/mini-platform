import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { words } from "./api";
import "./styles.css";
import "./practise.css";

const root = document.getElementById("app");
if (root) {
  mini.ready().then(() => render(<App />, root), (e: unknown) => {
    const p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = words(e);
    root.replaceChildren(p);
  });
}
