import "@mini/kit";
import { render } from "preact";
import { useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Section } from "@mini/kit";
import type { Actions } from "./worker";

const tour = mini.typed<Actions>();

function App() {
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function bump() {
    setError(null);
    try { setCount((await tour.call("captour.kv.v1", {})).count); } catch (e) { setError((e as Error).message); }
  }
  // schedule is called from the view: the host only lets the app itself manage its schedules.
  async function scheduleIt() {
    setError(null);
    try {
      const r = await mini.cap<{ schedule: { describe: string } }>("schedule", "set", { id: "tour", action: "captour.kv.v1", every: "15m", label: "Count every 15 minutes" });
      mini.ui.toast(`Scheduled: ${r.schedule.describe}`);
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <div class="mini-root" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, maxWidth: 420 }}>
      <Section title="Capability Tour" sub="Each action in this app uses one capability. Call them with `mini call`.">
        <div style={{ display: "flex", gap: 8 }}>
          <Button kind="primary" onClick={bump}>Count{count === null ? "" : ` (${count})`}</Button>
          <Button onClick={scheduleIt}>Count every 15 minutes</Button>
        </div>
        <ErrorNote error={error} />
      </Section>
    </div>
  );
}

const root = document.getElementById("app")!;
mini.ready().then(() => render(<App />, root), (e) => { root.textContent = (e as Error).message; });
