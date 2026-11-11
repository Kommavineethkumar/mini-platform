// Settings, Privacy and data: Lock now and auto-lock (DP9).
import { useState } from "preact/hooks";
import { Button, ErrorNote, Select, Toggle } from "@mini/kit";
import { api, type DataProtectionStatus } from "../../api/client";
import { useAction } from "../common/hooks";
import { IDLE_CHOICES, unlockHint } from "./privacyModel";

export function LockSection({ s, reload, Card }: { s: DataProtectionStatus; reload: () => void; Card: (p: { title: string; sub?: string; children?: any }) => any }) {
  const act = useAction();
  const al = s.autoLock ?? { idleMinutes: 0, onSleep: false, custom: false };
  const [idle, setIdle] = useState(String(al.idleMinutes));
  const set = async (b: { idleMinutes?: number; onSleep?: boolean }) => { if (await act.run(() => api.dpAutoLock(b))) reload(); };
  const options = IDLE_CHOICES.some((c) => c.minutes === al.idleMinutes) ? IDLE_CHOICES : [...IDLE_CHOICES, { minutes: al.idleMinutes, label: `${al.idleMinutes} minutes` }];
  return (
    <Card title="Lock" sub="Locking closes your data until you open it again. Mini keeps running; what you had open stays where it is.">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>Lock Mini now</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{unlockHint(s)}</div></div>
        <Button icon="lock" disabled={act.busy} onClick={async () => { if (await act.run(() => api.dpLock("manual"))) reload(); }}>Lock now</Button>
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>Lock when I am away</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>After this long without using Mini.{s.hasOsSlot && !al.custom ? " Off by default, because Mini opens again by itself when it restarts." : ""}</div></div>
        <Select<string> value={idle} width={150} options={options.map((c) => ({ value: String(c.minutes), label: c.label }))} onChange={(v) => { setIdle(v); void set({ idleMinutes: Number(v) }); }} />
      </div>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>Lock when the computer sleeps</div><div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Also when the lid closes or the screen locks, as far as Mini can tell.</div></div>
        <Toggle on={al.onSleep} label="Lock when the computer sleeps" onChange={(v) => void set({ onSleep: v })} />
      </div>
      <ErrorNote error={act.error} />
    </Card>
  );
}
