import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { explain } from "./core";
import "@mini/kit/src/parts/homeApp.css";
import "./styles.css";

mini.ready().then(() => render(<App />, document.getElementById("app")!), e => {
  const root = document.getElementById("app")!;
  const p = document.createElement("p");
  p.className = "boot-error";
  p.textContent = explain(e);
  root.replaceChildren(p);
});
