// "It works in the background, and that part is off": one press turns it on where the person already is, right after an install and
// on the app's own Library page. The host decides what may be turned on (an organization can refuse services from outside Mini), so
// this shows nothing for an app with no background work, one that is on, and one that can't be turned on. Settings › Background
// tasks has the same switch with everything else about it.
import { useState } from "preact/hooks";
import { Button, ErrorNote } from "@mini/kit";
import { api } from "../../api/client";
import { runningTick } from "../../state/store";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { turnOnOffer } from "../settings/runningModel";

export function TurnOnBackground({ appId }: { appId: string }) {
  const list = useLoad(() => api.running(), [appId]);
  useWatch(() => [runningTick.value], () => { void list.reload(); });
  const act = useAction();
  const [on, setOn] = useState<string>();
  const offer = turnOnOffer(list.data?.items.find((r) => r.appId === appId));
  if (on) return <p role="status" data-testid="background-on" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>{on} is on. You can pause it or turn it off in Settings › Advanced › Background tasks.</p>;
  if (!offer) return null;
  const turnOn = async () => {
    const row = await act.run(() => api.runningAct(appId, "enable"));
    if (row) setOn(row.name);
  };
  return (
    <div data-testid="background-off" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: "var(--fs-sm)" }}>{offer.text}{offer.when && <span class="muted" style={{ display: "block" }}>{offer.when}</span>}</div>
        <Button size="sm" onClick={() => void turnOn()} disabled={act.busy}>{act.busy ? "Turning on…" : "Turn on"}</Button>
      </div>
      <ErrorNote error={act.error} />
    </div>
  );
}
