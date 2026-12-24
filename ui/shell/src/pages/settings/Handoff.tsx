// Settings › Hand-off: Cairn's home in Settings (docs/design/mini-vision/settings.html#handoff). "Keep my stones" (off by
// default), each kept stone and where it waits, and the paired devices with a way to cut one off. Stones stay on this computer for
// now: no channel to a paired device carries them yet, so the page says so and sends nothing. The devices listed are Mini
// Relay's remembered devices (pages/relay/Devices.tsx); revoking one is the same "Forget" Relay offers.
import { Banner, Button, ErrorNote, Section, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { askConfirm } from "../../state/store";
import { labCairn } from "../../state/labs";
import { fadesAt, triggerText, whereLine } from "../../state/cairn";
import { cairnNow, forget, keepMyStones, setKeepMyStones, stoneClock, stones, stonesOpen } from "../../state/cairnStore";
import { useRef } from "preact/hooks";
import { useAction, useLoad, useRowMotion } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { saveSetting, useCoreSettings } from "./core";
import { Setting, SettingGroup } from "./SettingsUi";
import { labRowId } from "./Labs";

export const HANDOFF_STAY = "Pane notes stay on this computer for now. No paired device receives them yet, and Mini never sends a note you did not keep.";

export function Handoff(props: PageProps) {
  const core = useCoreSettings();
  const act = useAction();
  const on = labCairn.value;
  const keepOn = core.data ? core.get<unknown>("cairn.keepStones", false) === true : keepMyStones.value;
  const list = stones.value;
  const keptList = list.filter((s) => s.state === "kept");
  const draftCount = list.length - keptList.length;
  const now = cairnNow.value;

  const kept = useRef<HTMLDivElement>(null);
  useRowMotion(kept, keptList.map((s) => s.id));

  const flip = async (next: boolean) => {
    const ok = await act.run(async () => { await setKeepMyStones(next, saveSetting); return true; });
    await core.reload();
    if (ok !== undefined) props.toast(next ? "Keep my pane notes is on. Every note Mini drafts is kept at once." : "Keep my pane notes is off. A note is kept only when you press Keep.");
  };

  return (
    <>
      <Section title="Hand-off" sub="Where the pane notes you kept wait. When you leave a pane, Mini drafts a note of where you were and what you were about to do. A draft stays on this computer until you keep it. Mini never drafts one for a private window.">
        {!on && (
          <Banner tone="info" role="note" action={<Button size="sm" onClick={() => props.navigate("settings", { section: "labs", row: labRowId("cairn") })}>Turn it on in Labs</Button>}>“A note when you leave a pane” is off, so Mini drafts no notes.</Banner>
        )}
        <Banner tone="info" role="note">{HANDOFF_STAY}</Banner>
        <SettingGroup id="handoff">
          <Setting id="keep-stones" title="Keep my pane notes" sub={keepOn ? "On. Every note Mini drafts is kept at once." : "Off. A note is kept only when you press Keep."}
            help="Off by default. With it off, a draft stays a draft until you press Keep on it, and it goes at midnight if you do not."
            control={<Toggle label="Keep my pane notes" on={keepOn} disabled={!core.data || act.busy} onChange={(next) => void flip(next)} />} />
        </SettingGroup>
        <ErrorNote error={act.error ?? core.error} />
      </Section>

      <Section title="Kept pane notes" sub={draftCount ? `${draftCount} ${draftCount === 1 ? "draft waits" : "drafts wait"} on this computer for you to keep or let go.` : "Each note you kept, and where it waits."}>
        <SettingGroup boxRef={kept} id="kept-stones">
          {keptList.length ? keptList.map((s) => (
            <Setting key={s.id} flipKey={s.id} title={s.about} sub={`${whereLine(s)} · waits on this computer${s.trigger ? `, back ${triggerText(s.trigger, now, stoneClock)}` : `, goes ${new Date(fadesAt(s)).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`}`}
              control={<Button onClick={() => forget(s.id)}>Forget</Button>} />
          )) : <div class="hint" style={{ padding: "var(--sp-2) var(--sp-3)" }}>No kept pane notes.</div>}
        </SettingGroup>
        {on && <div><Button onClick={() => { stonesOpen.value = true; }}>Open pane notes</Button></div>}
      </Section>

      <PairedDevices navigate={props.navigate} />
    </>
  );
}

/** Mini Relay's remembered devices: the devices that could hold a stone once stones travel. Forgetting one cuts it off. */
function PairedDevices({ navigate }: { navigate: PageProps["navigate"] }) {
  // Keep this read quiet on failure, without treating a failed check as a verified empty list.
  const load = useLoad(() => api.relayDevices().catch(() => null), []);
  const action = useAction();
  const devices = Array.isArray(load.data?.devices) ? load.data.devices : undefined;
  const list = useRef<HTMLDivElement>(null);
  useRowMotion(list, devices?.map((d) => d.id));
  const revoke = (id: string, label: string) => askConfirm({
    title: `Revoke ${label || "this device"}?`,
    body: `${label || "This device"} must pair again before it can reach this computer.`,
    confirm: "Revoke",
    danger: true,
    run: async () => { await action.run(async () => { await api.forgetRelayDevice(id); await load.reload(); }); },
  });
  return (
    <Section title="Paired devices" sub="Devices that can reach this computer. One you revoke has to pair again, and keeps what it already had until it next connects.">
      <ErrorNote error={action.error} />
      <SettingGroup boxRef={list} id="paired-devices">
        {devices?.length ? devices.map((d) => (
          <Setting key={d.id} flipKey={d.id} title={d.label || "Unnamed device"} sub={`${d.scope === "full" ? "Full access" : "Read only"} · holds no pane notes · last used ${new Date(d.lastUsedAt).toLocaleString()}`}
            control={<Button disabled={action.busy} onClick={() => revoke(d.id, d.label)}>Revoke {d.label || "device"}</Button>} />
        )) : <div class="hint" style={{ padding: "var(--sp-2) var(--sp-3)" }}>
          <span role="status">{devices ? "No paired devices." : load.loading ? "Checking paired devices…" : "Mini couldn’t check paired devices."}</span>{" "}
          <Button onClick={() => navigate("settings", { section: "relay" })}>{devices ? "Pair one in Mini Relay" : "Open Mini Relay"}</Button>
        </div>}
      </SettingGroup>
    </Section>
  );
}
