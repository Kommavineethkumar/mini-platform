import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import "./styles.css";
mini.ready().then(() => render(<App />, document.getElementById("app")!), e => { document.getElementById("app")!.textContent = String(e?.message ?? e); });
