import "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./styles.css";

function App() {
  const [items, setItems] = useState([]);
  const [title, setTitle] = useState("");

  const refresh = () => mini.call("pulse.items.list.v1", {}).then((r) => setItems(r.items));
  useEffect(() => { refresh(); }, []);

  const add = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    await mini.call("pulse.items.add.v1", { title });
    setTitle("");
    refresh();
  };
  const toggle = (id) => mini.call("pulse.items.toggle.v1", { id }).then(refresh);
  const open = items.filter((i) => !i.done).length;

  return h("main", { class: "pulse" },
    h("form", { class: "add", onSubmit: add },
      h("label", { class: "lbl", for: "new" }, "Add an item"),
      h("div", { class: "row" },
        h("input", { id: "new", class: "inp", value: title, placeholder: "What needs doing?", onInput: (e) => setTitle(e.target.value) }),
        h("button", { class: "btn primary", type: "submit", disabled: !title.trim() }, "Add"))),
    h("section", { class: "card", "aria-label": "Items" },
      h("p", { class: "muted num", role: "status" }, open + " open of " + items.length),
      items.length
        ? h("ul", { class: "list" }, items.map((i) => h("li", { key: i.id },
            h("label", { class: "item" + (i.done ? " done" : "") },
              h("input", { type: "checkbox", checked: i.done, onChange: () => toggle(i.id) }),
              h("span", null, i.title)))))
        : h("p", { class: "muted" }, "Nothing yet. Add the first item above.")));
}

const root = document.getElementById("app");
mini.ready().then(
  () => { render(h(App), root); mini.ui.setTitle("Pulse"); },
  (e) => { root.textContent = e.message; }, // not inside Mini, or the shell did not answer
);
