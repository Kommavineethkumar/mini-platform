// Appearance -> Look and the Liquid Glass group (design 2026-11-21, sections 2, 6 and 8). Classic is today's Mini and the default; the
// group shows only while Liquid Glass is picked and the host can draw it. Switching back to Classic hides the group and keeps its values.
import { useEffect, useState } from "preact/hooks";
import { Button, Field, Segmented, Select, Toggle } from "@mini/kit";
import {
  glassClarity, glassMotion, glassReflection, glassStyle, glassSupported, glassTint, glassTintStrength, glassWallpaper, lookPref, reduceTransparency, REFLECTION_MAX,
  REFLECTION_PRESETS, reflectionPreset, setGlassClarity, setGlassMotion, setGlassReflection, setGlassStyle, setGlassTint, setGlassTintStrength, setGlassWallpaper, setLook,
  type GlassMotion, type GlassStyle, type GlassTint, type Look, type ReflectionPreset,
} from "../../state/glass";
import { Setting, SettingGroup } from "./SettingsUi";

const ROW = { display: "flex", alignItems: "center", gap: 8 };
// A fieldset disables every button in the switch at once (and takes them out of the tab order); the reset drops its default frame.
const FIELDSET = { border: 0, padding: 0, margin: 0, minWidth: 0 };

function lookSub(): string {
  if (!glassSupported.value) return "Liquid Glass needs macOS 26 or later.";
  if (lookPref.value === "liquid" && reduceTransparency.value) return "Classic while Reduce transparency is on in macOS.";
  return "Classic, or Liquid Glass.";
}

export function LookSetting() {
  const supported = glassSupported.value;
  return (
    <Setting id="look" title="Look" sub={lookSub()} help="Classic is the Mini you know. Liquid Glass draws the sidebar, top bar and app surfaces as native glass over a wallpaper or your desktop. Mini shows Classic whenever macOS asks for less transparency."
      control={<fieldset disabled={!supported} style={{ ...FIELDSET, opacity: supported ? 1 : 0.5 }}>
        <Segmented<Look> label="Look" value={supported ? lookPref.value : "classic"} onChange={setLook} items={[{ value: "classic", label: "Classic" }, { value: "liquid", label: "Liquid Glass" }]} />
      </fieldset>} />
  );
}

/** A path typed in full; saved on Enter or Use. Empty lets the real desktop show through. */
function WallpaperControl() {
  const saved = glassWallpaper.value ?? "";
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  return (
    <div style={ROW}>
      <Field ariaLabel="Wallpaper path" mono width={240} placeholder="Path to a picture" value={draft} onInput={setDraft} onEnter={() => setGlassWallpaper(draft)} />
      <Button size="sm" disabled={draft.trim() === saved} onClick={() => setGlassWallpaper(draft)}>Use</Button>
      <Button size="sm" disabled={!saved && !draft} onClick={() => { setDraft(""); setGlassWallpaper(null); }}>Clear</Button>
    </div>
  );
}

function Slider({ label, value, max, unit, onInput }: { label: string; value: number; max: number; unit: string; onInput: (v: number) => void }) {
  return (
    <div style={ROW}>
      <input type="range" min="0" max={String(max)} step="1" aria-label={label} value={value} onInput={(e) => onInput(Number(e.currentTarget.value))} />
      <span>{value}{unit}</span>
    </div>
  );
}

const PRESET_LABELS: Record<ReflectionPreset, string> = { off: "Off", subtle: "Subtle", reference: "Reference" };

export function LiquidGlassGroup() {
  if (lookPref.value !== "liquid" || !glassSupported.value) return null;
  const tint = glassTint.value;
  const r = glassReflection.value;
  const preset = reflectionPreset(r);
  const presets: { value: ReflectionPreset | "custom"; label: string }[] = (Object.keys(REFLECTION_PRESETS) as ReflectionPreset[]).map((p) => ({ value: p, label: PRESET_LABELS[p] }));
  if (preset === "custom") presets.push({ value: "custom", label: "Custom" });
  const pickPreset = (p: ReflectionPreset | "custom") => { if (p !== "custom") setGlassReflection(REFLECTION_PRESETS[p]); };
  return (
    <>
      <SettingGroup title="Liquid Glass">
        <Setting id="glass-wallpaper" title="Wallpaper" sub="The picture behind the glass." help="Mini draws it behind its own windows only. Leave it empty to let your real desktop show through."
          control={<WallpaperControl />} />
        <Setting id="glass-style" title="Glass" sub="Regular frosts; Clear shows more behind it."
          control={<Segmented<GlassStyle> label="Glass" value={glassStyle.value} onChange={setGlassStyle} items={[{ value: "regular", label: "Regular" }, { value: "clear", label: "Clear" }]} />} />
        <Setting id="glass-clarity" title="Clarity" sub="How much of what is behind the glass shows through." help="At 0 Mini tints the glass enough to keep every text readable over any picture. Higher shows more of the picture and leaves readability to it. Increase Contrast in macOS keeps the full tint."
          control={<Slider label="Clarity" value={glassClarity.value} max={100} unit="%" onInput={setGlassClarity} />} />
        <Setting id="glass-tint" title="Tint" sub="Color the glass."
          control={<Select<GlassTint> label="Tint" width={180} value={tint} onChange={setGlassTint} options={[{ value: "none", label: "None" }, { value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "accent", label: "Accent" }]} />} />
        {tint !== "none" && <Setting id="glass-tint-strength" title="Tint strength" sub="How much color the glass takes."
          control={<Slider label="Tint strength" value={glassTintStrength.value} max={100} unit="%" onInput={setGlassTintStrength} />} />}
        <Setting id="glass-motion" title="Glass motion" sub="Reduced stops springs and pulses on glass." help="Mini also stops them whenever your Motion setting or macOS asks for reduced motion."
          control={<Segmented<GlassMotion> label="Glass motion" value={glassMotion.value} onChange={setGlassMotion} items={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }]} />} />
      </SettingGroup>
      <SettingGroup title="Extra light effects" sub="Mini uses Apple's glass as it is. These add light of our own on top. Off by default.">
        <Setting id="glass-reflection" title="Reflections" sub="Light on the glass edges and surface." help="Reference matches the look Liquid Glass was designed against. Moving a slider below makes your own mix."
          control={<Segmented<ReflectionPreset | "custom"> label="Reflections" value={preset} onChange={pickPreset} items={presets} />} />
        <Setting id="glass-rim" title="Rim" sub="The highlight along each edge."
          control={<Slider label="Rim" value={r.rim} max={REFLECTION_MAX.rim} unit="%" onInput={(rim) => setGlassReflection({ rim })} />} />
        <Setting id="glass-sheen" title="Sheen" sub="The diagonal sweep across the surface."
          control={<Slider label="Sheen" value={r.sheen} max={REFLECTION_MAX.sheen} unit="%" onInput={(sheen) => setGlassReflection({ sheen })} />} />
        <Setting id="glass-bloom" title="Bloom" sub="How much the picture behind brightens."
          control={<Slider label="Bloom" value={r.bloom} max={REFLECTION_MAX.bloom} unit="%" onInput={(bloom) => setGlassReflection({ bloom })} />} />
        <Setting id="glass-angle" title="Light angle" sub="Where the light comes from."
          control={<Slider label="Light angle" value={r.angle} max={REFLECTION_MAX.angle} unit="°" onInput={(angle) => setGlassReflection({ angle })} />} />
        <Setting id="glass-follow" title="Follow the pointer" sub="The sheen shifts as the pointer moves." help="Off whenever motion is reduced."
          control={<Toggle label="Follow the pointer" on={r.follow} onChange={(follow) => setGlassReflection({ follow })} />} />
      </SettingGroup>
    </>
  );
}
