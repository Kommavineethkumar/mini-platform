import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./ui/App";
import { makeServices } from "./host";
import "./styles.css";

const root = document.getElementById("app")!;

mini.ready().then(async () => {
  mini.ui.setTitle("Moldable");
  render(<App services={await makeServices()} />, root);
}, (e: unknown) => {
  const p = document.createElement("p");
  p.className = "boot-error";
  p.textContent = e instanceof Error ? e.message : "Moldable could not start. Open it from Mini.";
  root.replaceChildren(p);
});
