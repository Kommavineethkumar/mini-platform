// Settings, Privacy and data: Lock now and auto-lock (DP9).
import { useState } from "preact/hooks";
import { Button, ErrorNote, Select, Toggle } from "@mini/kit";
import { api, type DataProtectionStatus } from "../../api/client";
import { useAction } from "../common/hooks";
import { ConfirmDialog } from "../common/ui";
import { Setting, SettingGroup } from "./SettingsUi";
import { IDLE_CHOICES, LOCK_ASK, nothingToOpenWith, ownerCheckFirst, ownerCheckHelp, ownerCheckName, unlockHint } from "./privacyModel";

export function LockSection({ s, reload }: { s: DataProtectionStatus; reload: () => void }) {
  const act = useAction();
  const al = s.autoLock ?? { idleMinutes: 0, onSleep: false, custom: false };
  const [idle, setIdle] = useState(String(al.idleMinutes));
  const [asking, setAsking] = useState(false);
  const set = async (b: { idleMinutes?: number; onSleep?: boolean }) => { if (await act.run(() => api.dpAutoLock(b))) reload(); else setIdle(String(al.idleMinutes)); };
  const lock = async () => { const r = await act.run(() => api.dpLock("manual")); if (r) { setAsking(false); reload(); } };
  const stuck = nothingToOpenWith(s);
  const options = IDLE_CHOICES.some((c) => c.minutes === al.idleMinutes) ? IDLE_CHOICES : [...IDLE_CHOICES, { minutes: al.idleMinutes, label: `${al.idleMinutes} minutes` }];
  return (
    <SettingGroup id="lock" title="Lock" sub="Closes your data until you open it again.">
      <Setting id="lock-now" title="Lock Mini now" sub={unlockHint(s)} help="Mini keeps running; what you had open stays where it is."
        control={<Button icon="lock" disabled={act.busy} onClick={() => { if (stuck) { act.setError(undefined); setAsking(true); } else void lock(); }}>Lock now</Button>} />
      <Setting id="lock-idle" title="Lock when I am away" sub="After this long without using Mini." help={s.hasOsSlot && !al.custom ? "Off by default, because Mini opens again by itself when it restarts." : undefined}
        control={<Select<string> ariaLabel="Lock when I am away" value={idle} width={220} options={options.map((c) => ({ value: String(c.minutes), label: c.label }))} onChange={(v) => { setIdle(v); void set({ idleMinutes: Number(v) }); }} />} />
      <Setting id="lock-sleep" title="Lock when the computer sleeps" sub="Also when the lid closes or the screen locks." help="As far as Mini can tell, which depends on what your system reports."
        control={<Toggle on={al.onSleep} label="Lock when the computer sleeps" onChange={(v) => void set({ onSleep: v })} />} />
      {s.touchId?.available && (
        <Setting id="lock-touch-id" title={`Use ${ownerCheckName(s)}`} sub={`${ownerCheckFirst(s)} opens Mini after Lock now, and confirms before a saved secret is shown or an agent or app uses a saved login.`}
          help={ownerCheckHelp(s)}
          control={<Toggle on={s.touchId.enabled} label={`Use ${ownerCheckName(s)}`} onChange={(v) => void (async () => { if (await act.run(() => api.dpTouchId(v))) reload(); })()} />} />
      )}
      {stuck && (al.idleMinutes > 0 || al.onSleep) && <div role="note" data-lock-stuck="" style={{ fontSize: "var(--fs-sm)", padding: "0 0 var(--sp-3)" }}>Mini locks by itself, and there is nothing to open it with yet. Save your recovery key or add a passphrase.</div>}
      <ErrorNote error={asking ? undefined : act.error} />
      {asking && <ConfirmDialog title={LOCK_ASK.title} confirm={LOCK_ASK.confirm} danger busy={act.busy} error={act.error} onConfirm={() => void lock()} onClose={() => setAsking(false)}>
        <div style={{ fontSize: "var(--fs-body)", lineHeight: "var(--lh)" }}>{LOCK_ASK.body} Save your recovery key or add a passphrase first, both on this page.</div>
      </ConfirmDialog>}
    </SettingGroup>
  );
}
