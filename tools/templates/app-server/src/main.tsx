import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, onState, start } from "./api";
import { mini, type HelperState } from "./mini.js";

interface Item { id: number; name: string }

function App() {
  const [state, setState] = useState<HelperState>({ phase: "idle" });
  const [items, setItems] = useState<Item[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => api<{ items: Item[] }>("GET", "/items").then((r) => setItems(r.items), (e) => setError(e.message)), []);
  useEffect(() => { const off = onState(setState); void start(); return off; }, []);
  useEffect(() => { if (state.phase === "ready") void load(); }, [state.phase, load]);
  if (state.phase === "failed") return <main className="page"><h1>__TITLE__ could not start</h1><p>{state.message}</p><pre>{state.logTail}</pre><button type="button" className="btn primary" onClick={() => void start()}>Try again</button></main>;
  if (state.phase !== "ready") return <main className="page"><p role="status">{state.note ?? "Opening…"}</p></main>;
  return (
    <main className="page">
      <h1>__TITLE__</h1>
      {error && <p role="alert" className="error">{error}</p>}
      <form className="bar" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; try { await api("POST", "/items", { name }); setName(""); setError(""); await load(); } catch (x) { setError((x as Error).message); } }}>
        <input className="inp" aria-label="New item" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn primary">Add</button>
      </form>
      <ul>{items.map((i) => <li key={i.id}>{i.name}</li>)}</ul>
    </main>
  );
}

const root = document.getElementById("app")!;
mini.ready().then(() => createRoot(root).render(<App />), (e) => { root.textContent = e.message; });
