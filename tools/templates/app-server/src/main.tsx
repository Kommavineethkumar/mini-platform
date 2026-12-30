import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, NoAnswer, onState, restart, start } from "./api";
import { mini, type HelperState } from "./mini.js";

interface Item { id: number; name: string }

function App() {
  const [state, setState] = useState<HelperState>({ phase: "idle" });
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [name, setName] = useState("");
  const [error, setError] = useState<Error>();
  const load = useCallback(() => api<{ items: Item[]; total: number }>("GET", "/items").then((r) => { setItems(r.items); setTotal(r.total); setError(undefined); }, setError), []);
  useEffect(() => { const off = onState(setState); void start(); return off; }, []);
  useEffect(() => { if (state.phase === "ready") void load(); }, [state.phase, load]);
  if (state.phase === "failed") return <main className="page"><h1>__TITLE__ could not start</h1><p>{state.message}</p><pre>{state.logTail}</pre><button type="button" className="btn primary" onClick={() => void start()}>Try again</button></main>;
  if (state.phase !== "ready") return <main className="page"><p role="status">{state.note ?? "Opening…"}</p></main>;
  return (
    <main className="page">
      <h1>__TITLE__</h1>
      {error && <p role="alert" className="error">{error.message} {error instanceof NoAnswer && <button type="button" className="btn" onClick={() => void restart()}>Start it again</button>}</p>}
      <form className="bar" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; try { await api("POST", "/items", { name }); setName(""); await load(); } catch (x) { setError(x as Error); } }}>
        <input className="inp" aria-label="New item" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn primary">Add</button>
      </form>
      <ul>{items.map((i) => <li key={i.id}>{i.name}</li>)}</ul>
      {total > items.length && <p>The newest {items.length} of {total.toLocaleString()}.</p>}
    </main>
  );
}

const root = document.getElementById("app")!;
mini.ready().then(() => createRoot(root).render(<App />), (e) => { root.textContent = e.message; });
