// The person's surface picker (CONTRACT § 3.14, AK7): for one app, which of the places it can show up are on, and where a status
// line sits. Used in the Library page of an app. The same choices are in the context menu of the app's sidebar button (frame/AppSurfaceMenu.tsx).
// Each switch asks the host, which applies it and tells every window; the list here comes from the host's answer.
import { useEffect } from "preact/hooks";
import { ErrorNote, Section, Select, SettingRow, Toggle } from "@mini/kit";
import { useAction } from "./hooks";
import { pickerRows, placementLabel, setSurface, surfaces, wireSurfaces } from "../../state/surfaces";

export function SurfacePicker({ appId, toast }: { appId: string; toast?: (t: string) => void }) {
  useEffect(() => { wireSurfaces(); }, []);
  const act = useAction();
  const app = surfaces.value.find((a) => a.appId === appId);
  const rows = pickerRows(app);
  if (!rows.length) return null;
  const change = async (id: string, body: { on?: boolean; placement?: string }, said?: string) => {
    const ok = await act.run(() => setSurface(appId, id, body));
    if (ok !== undefined && said) toast?.(said);
  };
  return (
    <Section title="Where it appears" sub="Choose which of this app's places show up in Mini. Each one can use only what it lists, and turning it off stops it.">
      <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }} data-testid="surface-picker">
        {rows.map((r, i) => (
          <SettingRow key={r.id} first={i === 0} title={r.title}
            sub={<>{r.description ? `${r.description} ` : ""}<span class="muted">{r.where}</span></>}
            control={<div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}>
              {r.on && r.placements.length > 1 && (
                <Select ariaLabel={`Where ${r.title} shows`} width={150} value={r.placement ?? r.placements[0]} onChange={(v) => change(r.id, { placement: v })} options={r.placements.map((p) => ({ value: p, label: placementLabel(p) }))} />
              )}
              <Toggle on={r.on} label={`Show ${r.title}`} disabled={act.busy} onChange={(on) => change(r.id, { on }, on ? `${r.title} is on` : `${r.title} is off`)} />
            </div>} />
        ))}
      </div>
      <ErrorNote error={act.error} />
    </Section>
  );
}
