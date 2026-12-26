import "@mini/kit";
import "./styles.css";
import "./pages/pages.css";
import "./pages/share/share.css";
import "./pages/keys/keys.css";
import { mount } from "./ui/App";

const el = document.getElementById("app")!;
mount(el).catch((e) => {
  el.textContent = `Remote could not start: ${e instanceof Error ? e.message : String(e)}`;
});
