import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import "./styles.css";

const root = document.getElementById("app");
if (root) {
  mini.ready().then(
    () => render(<App />, root),
    (e) => {
      const p = document.createElement("p");
      p.className = "boot-error";
      p.textContent = (e as { message?: string } | null)?.message || "Mini did not answer. Open this from inside Mini.";
      root.replaceChildren(p);
    },
  );
}
