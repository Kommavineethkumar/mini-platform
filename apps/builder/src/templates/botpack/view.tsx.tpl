import "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./styles.css";

function App() {
  const [macros, setMacros] = useState([]);
  const [cases, setCases] = useState([]);

  useEffect(() => {
    mini.call("desk.macros.list.v1", {}).then((r) => setMacros(r.macros));
    mini.call("desk.cases.list.v1", {}).then((r) => setCases(r.cases));
  }, []);

  return h("main", { class: "desk" },
    h("section", { class: "card", "aria-label": "Replies the bot can use" },
      h("h2", { class: "lbl" }, "Replies"),
      h("ul", { class: "list" }, macros.map((m) => h("li", { key: m.id }, h("b", null, m.title), h("span", { class: "muted" }, m.text))))),
    h("section", { class: "card", "aria-label": "Case log" },
      h("h2", { class: "lbl" }, "Case log"),
      cases.length
        ? h("ul", { class: "list" }, cases.slice(-6).reverse().map((c, i) => h("li", { key: i }, h("b", null, c.outcome), h("span", { class: "muted" }, c.summary))))
        : h("p", { class: "muted" }, "Cases the bot logs show up here.")));
}

const root = document.getElementById("app");
mini.ready().then(
  () => { render(h(App), root); mini.ui.setTitle("Support desk"); },
  (e) => { root.textContent = e.message; }, // not inside Mini, or the shell did not answer
);
