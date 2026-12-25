// Tells the person what is stored and what is not. Keep it on every screen: a save that fails must never go unseen.
import { useDb } from "../db/page.ts";

const sentence = (s = "") => (/[.!?]$/.test(s) ? s : `${s}.`);
const changes = (n: number) => (n === 1 ? "1 change is" : `${n} changes are`);

export function SaveState() {
  const db = useDb(), { state, waiting, message, left } = db.status;
  return (
    <>
      <p className="saved" role="status">{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : ""}</p>
      {state === "failed" && (
        <div className="notice" role="alert">
          <p><strong>{waiting ? `${changes(waiting)} not saved yet.` : "The newest data could not be read."}</strong> {sentence(message)} {waiting > 0 && "Keep this window open: it goes on trying."}</p>
          <button type="button" className="btn" onClick={db.tryNow}>Try now</button>
        </div>
      )}
      {left.length > 0 && (
        <div className="notice" role="alert">
          <div>
            <strong>Not saved, because the same data was changed elsewhere:</strong>
            <ul>{left.map((l) => <li key={`${l.name} ${l.message}`}>{l.name}. {l.message}</li>)}</ul>
          </div>
          <button type="button" className="btn" onClick={db.seen}>OK</button>
        </div>
      )}
    </>
  );
}
