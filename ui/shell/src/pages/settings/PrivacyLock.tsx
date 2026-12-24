// Settings, Privacy and data: Lock now and auto-lock (DP9).
import { useState } from "preact/hooks";
import { Button, ErrorNote, Select, Toggle } from "@mini/kit";
import { api, type DataProtectionStatus } from "../../api/client";
import { useAction } from "../common/hooks";
import { Setting, SettingGroup } from "./SettingsUi";
import { IDLE_CHOICES, unlockHint } from "./privacyModel";

export function LockSection({ s, reload }: { s: DataProtectionStatus; reload: () => void }) {
  const act = useAction();
  const al = s.autoLock ?? { idleMinutes: 0, onSleep: false, custom: false };
  const [idle, setIdle] = useState(String(al.idleMinutes));
  const set = async (b: { idleMinutes?: number; onSleep?: boolean }) => { if (await act.run(() => api.dpAutoLock(b))) reload(); };
  const options = IDLE_CHOICES.some((c) => c.minutes === al.idleMinutes) ? IDLE_CHOICES : [...IDLE_CHOICES, { minutes: al.idleMinutes, label: `${al.idleMinutes} minutes` }];
  return (
    <SettingGroup id="lock" title="Lock" sub="Closes your data until you open it again.">
      <Setting id="lock-now" title="Lock Mini now" sub={unlockHint(s)} help="Mini keeps running; what you had open stays where it is."
        control={<Button icon="lock" disabled={act.busy} onClick={async () => { if (await act.run(() => api.dpLock("manual"))) reload(); }}>Lock now</Button>} />
      <Setting id="lock-idle" title="Lock when I am away" sub={`After this long without using Mini.${s.hasOsSlot && !al.custom ? " Off by default, because Mini opens again by itself when it restarts." : ""}`}
        control={<Select<string> ariaLabel="Lock when I am away" value={idle} width={150} options={options.map((c) => ({ value: String(c.minutes), label: c.label }))} onChange={(v) => { setIdle(v); void set({ idleMinutes: Number(v) }); }} />} />
      <Setting id="lock-sleep" title="Lock when the computer sleeps" sub="Also when the lid closes or the screen locks." help="As far as Mini can tell, which depends on what your system reports."
        control={<Toggle on={al.onSleep} label="Lock when the computer sleeps" onChange={(v) => void set({ onSleep: v })} />} />
      {s.touchId?.available && (
        <Setting id="lock-touch-id" title="Use Touch ID" sub="Your fingerprint opens Mini after Lock now, and confirms before a saved secret is shown or an agent or app uses a saved login."
          help={s.hasOsSlot ? "Mini asks for your account password if your fingerprint does not work." : "Opening Mini again with Touch ID needs the key to be kept in your Mac's keychain; here Mini only asks before a secret is shown or used."}
          control={<Toggle on={s.touchId.enabled} label="Use Touch ID" onChange={(v) => void (async () => { if (await act.run(() => api.dpTouchId(v))) reload(); })()} />} />
      )}
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}
