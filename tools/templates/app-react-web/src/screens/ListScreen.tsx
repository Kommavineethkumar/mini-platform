import { useDeferredValue, useState, type FormEvent } from "react";
import { useDb } from "../db/page.ts";
import { linkTo } from "../parts/route.ts";
import { Rows } from "../parts/Rows.tsx";

/** Kept while the app is open, so Back returns to the same words and place. */
const kept = { words: "", top: 0 };

export function ListScreen() {
  const db = useDb();
  const [words, setWords] = useState(kept.words);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const { rows, total } = db.tables.items.find({ words: useDeferredValue(words), sort: "-id" });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const item = { name: name.trim(), note: "", changed: Date.now() };
    try {
      db.write(`Add ${item.name}`, (t) => t.items.insert(item));
      setName(""); setError("");
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <>
      <h1>__TITLE__</h1>
      <form className="bar" onSubmit={add}>
        <input className="inp" aria-label="New item" placeholder="New item" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn primary">Add</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="bar">
        <input className="inp" type="search" aria-label="Search" placeholder="Search" value={words} onChange={(e) => { setWords((kept.words = e.target.value)); kept.top = 0; }} />
        <span className="count">{total.toLocaleString()} of {db.tables.items.count.toLocaleString()}</span>
      </div>
      {total === 0 ? <p className="empty">{db.tables.items.count ? "Nothing has these words." : "No items yet. Add the first one above."}</p> : (
        <Rows key={kept.words} rows={rows} height={44} label="Items" keep={kept}>
          {(item) => <a className="row" href={linkTo("item", item.id)}><span>{item.name}</span><span className="soft">{item.note}</span></a>}
        </Rows>
      )}
    </>
  );
}
