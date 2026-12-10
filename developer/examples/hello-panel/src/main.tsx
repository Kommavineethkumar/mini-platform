import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { Panel } from "./panel";

const root = document.getElementById("app")!;
mini.ready().then(() => render(<Panel host={mini} />, root), (e) => { root.textContent = (e as Error).message; });
