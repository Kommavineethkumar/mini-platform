import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import "./styles.css";

mini.ready().then(() => render(<App />, document.getElementById("app")!), e => { document.getElementById("app")!.textContent = String(e); });
