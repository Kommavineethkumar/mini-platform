// Theme backdrop editor (Labs, `labs.backdrop`): change a theme pack's moving background with a live preview. Every
// control writes one field of the pack's `backdrop` block (state/backdrop.ts); Save keeps it on the person's own pack, or
// adds a copy of a pack that ships with Mini or came installed (backdropSave.ts). The saved pack can be saved as a file
// and packaged as a theme for the portal, so an organisation's joiners see the same backdrop in setup.
import { Button, Dialog, Segmented, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { BACKDROP_FLOWS, BACKDROP_LIGHTS, BACKDROP_PARTICLES, resolveBackdrop, type BackdropFlow, type BackdropLight, type BackdropParticles, type PackBackdrop } from "../../state/backdrop";
import { switchPack } from "../../state/themeWipeShell";
import { resolvedTheme } from "../../state/store";
import { isUserPack, type ThemePack } from "../../state/themePack";
import { ThemeBackdrop } from "../../frame/ThemeBackdrop";
import { saveBackdrop } from "./backdropSave";

const PARTICLE_LABEL: Record<BackdropParticles, string> = { dust: "Dust", embers: "Embers", snow: "Snow", stars: "Stars", none: "None" };
const FLOW_LABEL: Record<BackdropFlow, string> = { drift: "Drift", swirl: "Swirl", rise: "Rise", fall: "Fall" };
const LIGHT_LABEL: Record<BackdropLight, string> = { "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right", center: "Middle" };
const SLIDERS: readonly { key: "density" | "speed" | "glow" | "shade" | "grain"; label: string; max: number; dflt: number }[] = [
  { key: "density", label: "How many", max: 1, dflt: 0.5 },
  { key: "speed", label: "Speed", max: 2, dflt: 1 },
  { key: "glow", label: "Light", max: 1, dflt: 0.6 },
  { key: "shade", label: "Shadow", max: 1, dflt: 0.5 },
  { key: "grain", label: "Grain", max: 1, dflt: 0.25 },
];

const row = { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "var(--sp-3)", minHeight: 34 } as const;

export function BackdropEditor({ pack, onClose, onSaved }: { pack: ThemePack; onClose: () => void; onSaved: (message: string) => void }) {
  const [draft, setDraft] = useState<PackBackdrop>(pack.backdrop ?? {});
  const [errors, setErrors] = useState<string[]>([]);
  const mode = resolvedTheme.value;
  const p = pack[mode];
  const spec = resolveBackdrop(draft, { ground: p.ground, ink: p.ink, accent: p.accent }, mode);
  const set = (patch: Partial<PackBackdrop>) => setDraft({ ...draft, ...patch });
  const setColor = (k: "glow" | "particle", v: string | undefined) => {
    const now = { ...(draft.colors?.[mode] ?? {}) };
    if (v === undefined) delete now[k]; else now[k] = v;
    const colors = { ...(draft.colors ?? {}), [mode]: now };
    if (!Object.keys(now).length) delete colors[mode];
    set({ colors: Object.keys(colors).length ? colors : undefined });
  };
  const own = isUserPack(pack.id);
  const save = () => {
    const r = saveBackdrop(pack, draft);
    if (!r.ok) { setErrors(r.errors); return; }
    // Your own copy becomes the pack in use, swept in when the wipe lab is on.
    if (r.copied) switchPack(r.pack.id);
    onSaved(r.copied ? `Saved as ${r.pack.name}` : `Saved the background of ${r.pack.name}`);
    onClose();
  };
  return (
    <Dialog title="Background" sub={`What ${pack.name} draws behind setup, in ${mode}. Particles move away from the pointer and part round the card.`} width={620} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>{own ? "Save" : "Save as your copy"}</Button></>}>
      <div data-backdrop-editor style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        <div style={{ position: "relative", height: 200, borderRadius: "var(--r-lg)", overflow: "hidden", border: "1px solid var(--hair)", background: spec.ground }}>
          <ThemeBackdrop spec={spec} avoid="[data-backdrop-mark]" label="preview" />
          <span data-backdrop-mark aria-hidden="true" style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", zIndex: 1, padding: "10px 16px", borderRadius: "var(--r-md)", background: p.raised, color: p.ink, fontWeight: "var(--fw-semibold)" }}>{pack.name}</span>{/* style-ok: preview label drawn over the canvas */}
        </div>
        <div style={row}><span>Particles</span>
          <Segmented<BackdropParticles> kind="choice" label="Particles" value={spec.particles} onChange={(v) => set({ particles: v })} items={BACKDROP_PARTICLES.map((v) => ({ value: v, label: PARTICLE_LABEL[v] }))} /></div>
        <div style={row}><span>Movement</span>
          <Segmented<BackdropFlow> kind="choice" label="Movement" value={spec.flow} onChange={(v) => set({ flow: v })} items={BACKDROP_FLOWS.map((v) => ({ value: v, label: FLOW_LABEL[v] }))} /></div>
        <div style={row}><span>Light from</span>
          <Select<BackdropLight> ariaLabel="Light from" width={180} value={spec.light} onChange={(v) => set({ light: v })} options={BACKDROP_LIGHTS.map((v) => ({ value: v, label: LIGHT_LABEL[v] }))} /></div>
        {SLIDERS.map((s) => {
          const v = draft[s.key] ?? s.dflt;
          return (
            <div style={row} key={s.key}><span>{s.label}</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)" }}>
                <input type="range" min="0" max={String(s.max)} step="0.05" aria-label={s.label} value={v} onInput={(e) => set({ [s.key]: Number(e.currentTarget.value) })} />
                <span class="num" style={{ width: 36, textAlign: "right" }}>{v.toFixed(2)}</span>
              </span></div>
          );
        })}
        <div style={row}><span>Move away from the pointer</span>
          <Segmented<"pointer" | "none"> kind="choice" label="Move away from the pointer" value={spec.react} onChange={(v) => set({ react: v })} items={[{ value: "pointer", label: "On" }, { value: "none", label: "Off" }]} /></div>
        {(["glow", "particle"] as const).map((k) => {
          const given = draft.colors?.[mode]?.[k];
          const shown = k === "glow" ? spec.glowColor : spec.particleColor;
          const label = k === "glow" ? `Light colour (${mode})` : `Particle colour (${mode})`;
          return (
            <div style={row} key={k}><span>{label}</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)" }}>
                <input type="color" aria-label={label} value={shown} onInput={(e) => setColor(k, e.currentTarget.value.toLowerCase())} />
                <Button size="sm" kind="ghost" disabled={!given} onClick={() => setColor(k, undefined)}>From the theme</Button>
              </span></div>
          );
        })}
        {errors.length > 0 && (
          <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>
            The background was not saved:
            <ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18 }}>{errors.map((e) => <li key={e}>{e}</li>)}</ul>{/* style-ok: list indent as in ThemePacks */}
          </div>
        )}
      </div>
    </Dialog>
  );
}
