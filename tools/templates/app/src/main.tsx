import "@mini/kit"; // design tokens + styles (light/dark follow the shell)
import { render } from "preact";
import { useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty, ErrorNote, Field } from "@mini/kit";
import type { Actions } from "./worker";

const actions = mini.typed<Actions>();

function App() {
  const [name, setName] = useState("");
  const [result, setResult] = useState<{ message: string; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function greet() {
    setBusy(true); setError(null);
    try {
      // Same code path an agent would use: the UI calls the worker action through the dispatcher.
      setResult(await actions.call("__NS__.greet.v1", { name }));
      mini.ui.setTitle("__TITLE__", "Greeted");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div class="mini-root" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, maxWidth: 420 }}>
      <Field label="Who should I greet?" value={name} onInput={setName} placeholder="Ada" onEnter={greet} />
      <div><Button kind="primary" onClick={greet} disabled={!name.trim() || busy}>{busy ? "Greeting…" : "Greet"}</Button></div>
      <ErrorNote error={error} />
      {result ? <div><b>{result.message}</b><div class="muted">{result.count} greeting{result.count === 1 ? "" : "s"} so far</div></div> : <Empty icon="agent" title="Nothing yet" sub="Type a name and press Greet." />}
    </div>
  );
}

const root = document.getElementById("app")!;
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = (e as Error).message; }, // not inside Mini, or the shell did not answer
);
