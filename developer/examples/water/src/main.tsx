import "@mini/kit";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty, ErrorNote, Field, StepsBar } from "@mini/kit";
import type { Actions } from "./worker";

const water = mini.typed<Actions>();

function App() {
  const [today, setToday] = useState<{ todayMl: number; goalMl: number } | null>(null);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => water.call("water.today.v1", {}).then(setToday, (e) => setError((e as Error).message));
  useEffect(() => {
    void refresh();
    const off = mini.on("visibility", (visible) => { if (visible) void refresh(); });
    return off;
  }, []);
  useEffect(() => { mini.ui.setTitle("Water", today ? `${today.todayMl} of ${today.goalMl} ml` : undefined); }, [today?.todayMl]);

  async function log(ml: number) {
    setError(null);
    try { setToday(await water.call("water.log.v1", { ml })); setCustom(""); } catch (e) { setError((e as Error).message); }
  }

  if (!today) return <div class="mini-root" style={{ padding: 20 }}>{error ?? "Loading…"}</div>;
  const customMl = Number(custom);
  return (
    <div class="mini-root" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, maxWidth: 380 }}>
      {today.todayMl === 0 ? <Empty icon="chart" title="Nothing logged yet" sub="Log a glass to get started." /> : (
        <div>
          <div class="num" style={{ fontSize: 30, fontWeight: 600 }}>{today.todayMl} <span class="muted" style={{ fontSize: 14 }}>of {today.goalMl} ml</span></div>
          <StepsBar done={Math.min(today.todayMl, today.goalMl)} total={today.goalMl} />
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <Button onClick={() => log(250)}>+ Glass 250 ml</Button>
        <Button onClick={() => log(500)}>+ Bottle 500 ml</Button>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <Field label="Other amount (ml)" value={custom} onInput={setCustom} onEnter={() => customMl > 0 && log(customMl)} width={160} />
        <Button kind="primary" disabled={!(customMl > 0)} onClick={() => log(customMl)}>Log</Button>
      </div>
      <ErrorNote error={error} />
    </div>
  );
}

const root = document.getElementById("app")!;
mini.ready().then(() => render(<App />, root), (e) => { root.textContent = (e as Error).message; });
