import { useState, type FormEvent } from "react";
import { useDb } from "../db/page.ts";
import { go, linkTo } from "../parts/route.ts";

export function ItemScreen({ id }: { id: string }) {
  const db = useDb();
  const item = db.tables.items.get(id);
  const [draft, setDraft] = useState({ name: item?.name ?? "", note: item?.note ?? "" });
  const [error, setError] = useState("");
  const back = <a href={linkTo()}>Back to the list</a>;
  if (!item) return <><h1>This item is no longer there</h1><p>{back}</p></>;
  const act = (run: () => void) => { try { run(); go(); } catch (x) { setError((x as Error).message); } };
  const save = (e: FormEvent) => {
    e.preventDefault();
    // Only what was changed here, so that another window's change of the other field stays.
    const change = { ...Object.fromEntries(Object.entries(draft).filter(([f, v]) => v !== item[f as keyof typeof draft])), changed: Date.now() };
    act(() => db.write(`Change ${item.name}`, (t) => t.items.update(id, change)));
  };
  return (
    <>
      <p>{back}</p>
      <h1>{item.name}</h1>
      <form className="fields" onSubmit={save}>
        <label>Name <input className="inp" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label>Note <textarea className="inp" rows={5} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="bar">
          <button type="submit" className="btn primary">Save</button>
          <button type="button" className="btn" onClick={() => act(() => db.write(`Delete ${item.name}`, (t) => t.items.remove(id)))}>Delete</button>
        </div>
      </form>
      <p className="soft">Changed {new Date(item.changed).toLocaleString()}</p>
    </>
  );
}
