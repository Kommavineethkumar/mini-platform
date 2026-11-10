import "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import "./styles.css";

const pad = (n) => String(n).padStart(2, "0");
const clock = (s) => pad(Math.floor(s / 60)) + ":" + pad(s % 60);
const LENGTHS = [15, 25, 50];

function App() {
  const [minutes, setMinutes] = useState(25);
  const [left, setLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState("");
  const [today, setToday] = useState({ sessions: 0, minutes: 0, notes: [] });
  const [saved, setSaved] = useState(false);

  const refresh = () => mini.call("focus.today.v1", {}).then(setToday);
  useEffect(() => { refresh(); }, []);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (!running || left > 0) return;
    setRunning(false);
    mini.call("focus.session.log.v1", { minutes }).then(refresh);
    mini.notify.toast("Focus session done: " + minutes + " minutes");
  }, [left, running]);

  const pick = (m) => { setMinutes(m); setLeft(m * 60); setRunning(false); };
  const saveNote = async () => {
    if (!note.trim()) return;
    await mini.call("focus.notes.save.v1", { text: note });
    setNote("");
    setSaved(true);
    setTimeout(() => setSaved(false), 1400);
    refresh();
  };

  return h("main", { class: "focus" },
    h("section", { class: "clock", "aria-label": "Timer" },
      h("div", { class: "time num", role: "timer" }, clock(left)),
      h("div", { class: "lengths", role: "group", "aria-label": "Session length" },
        LENGTHS.map((m) => h("button", { key: m, class: "chip" + (m === minutes ? " on" : ""), "aria-pressed": m === minutes, onClick: () => pick(m) }, m + " min"))),
      h("div", { class: "row" },
        h("button", { class: "btn primary", onClick: () => setRunning(!running) }, running ? "Pause" : "Start"),
        h("button", { class: "btn", onClick: () => pick(minutes) }, "Reset"))),
    h("section", { class: "notes", "aria-label": "Notes" },
      h("label", { class: "lbl", for: "note" }, "Note for this session"),
      h("textarea", { id: "note", class: "inp", rows: 3, value: note, placeholder: "What are you working on?", onInput: (e) => setNote(e.target.value) }),
      h("div", { class: "row" },
        h("button", { class: "btn", onClick: saveNote, disabled: !note.trim() }, saved ? "Saved" : "Save note"),
        h("span", { class: "muted num" }, today.sessions + " sessions · " + today.minutes + " min today")),
      today.notes.length
        ? h("ul", { class: "list" }, today.notes.slice(-4).reverse().map((n, i) => h("li", { key: i }, n.text)))
        : h("p", { class: "muted" }, "Your notes for today show up here.")));
}

const root = document.getElementById("app");
mini.ready().then(
  () => { render(h(App), root); mini.ui.setTitle("Focus"); },
  (e) => { root.textContent = e.message; }, // not inside Mini, or the shell did not answer
);
