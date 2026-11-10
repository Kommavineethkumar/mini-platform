import "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./styles.css";

const label = (r) => (r.ok ? "Up" : "Down");

function App() {
  const [state, setState] = useState({ results: [], at: 0 });
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);
  const [error, setError] = useState("");

  const read = () => mini.call("watch.status.v1", {}).then(setState);
  useEffect(() => {
    read();
    mini.cap("schedule", "list").then((r) => setWatching(r.schedules.some((s) => s.id === "watch")));
  }, []);

  const checkNow = async () => {
    setBusy(true); setError("");
    try { await mini.call("watch.check.v1", {}); } catch (e) { setError(e.message); }
    await read();
    setBusy(false);
  };
  // Only the view may manage the app's schedules: this switch is what makes the checks (and the top-bar alert) run on time.
  const toggle = async () => {
    if (watching) await mini.cap("schedule", "delete", { id: "watch" });
    else await mini.cap("schedule", "set", { id: "watch", action: "watch.check.v1", every: "5m" });
    setWatching(!watching);
  };

  return h("main", { class: "watch" },
    h("header", { class: "bar" },
      h("label", { class: "sw" },
        h("input", { type: "checkbox", checked: watching, onChange: toggle }),
        h("span", null, "Check every 5 minutes and alert me")),
      h("button", { class: "btn primary", onClick: checkNow, disabled: busy }, busy ? "Checking…" : "Check now")),
    error ? h("p", { class: "banner", role: "alert" }, error) : null,
    h("ul", { class: "eps", "aria-label": "Endpoints" },
      state.results.map((r) => h("li", { key: r.url, class: "ep" },
        h("span", { class: "dot " + (r.ok ? "ok" : "bad"), "aria-hidden": "true" }),
        h("div", { class: "txt" }, h("b", { class: "ell" }, r.name), h("span", { class: "muted ell mono" }, r.url)),
        h("span", { class: "state num" }, label(r) + " · " + r.ms + " ms")))),
    state.results.length ? null : h("p", { class: "muted" }, "No checks yet. Press Check now."));
}

const root = document.getElementById("app");
mini.ready().then(
  () => { render(h(App), root); mini.ui.setTitle("Endpoint watchdog"); },
  (e) => { root.textContent = e.message; },
);
