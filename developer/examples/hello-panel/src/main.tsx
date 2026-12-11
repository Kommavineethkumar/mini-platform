import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { Panel } from "./panel";

const root = document.getElementById("app");
if (!root) throw new Error("The page has no #app element to draw into.");
mini.ready().then(() => render(<Panel host={mini} />, root), (e) => { root.textContent = (e as Error).message; });
