// Appearance -> Look and the Liquid Glass group (design 2026-11-21, sections 2, 6 and 8). Classic is today's Mini and the default; the
// group shows only while Liquid Glass is picked and the host can draw it. Switching back to Classic hides the group and keeps its values.
// "Glass on this machine" says what this machine really draws (glassCapability.ts); Fog and its meter keep chrome text readable over
// the wallpaper (glassFog.ts), from docs/design/mini-vision/settings.html#looks.
import { useEffect, useState } from "preact/hooks";
import { Button, Field, Segmented, Select, Toggle, Range, platformKind, systemName } from "@mini/kit";
import {
  batterySaver, GLASS_DEFAULTS, glassClarity, glassFog, glassMotion, glassReflection, glassStyle, glassSupported, glassTint, glassTintStrength, glassWallpaper, lookPref, reduceTransparency, REFLECTION_MAX,
  REFLECTION_PRESETS, reflectionPreset, setGlassClarity, setGlassFog, setGlassMotion, setGlassReflection, setGlassStyle, setGlassTint, setGlassTintStrength, setGlassWallpaper, setLook,
  transparencyReduced, type GlassMotion, type GlassStyle, type GlassTint, type Look, type ReflectionPreset,
} from "../../state/glass";
import { glassContrast, glassContrastMeasured } from "../../state/glassBridge";
import { glassHere, lowPowerMode, type GlassMaterial } from "../../state/glassCapability";
import { TEXT_MIN } from "../../state/glassFog";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";

const ROW = { display: "flex", alignItems: "center", gap: 8 };
// A fieldset disables every button in the switch at once (and takes them out of the tab order); the reset drops its default frame.
const FIELDSET = { border: 0, padding: 0, margin: 0, minWidth: 0 };

function lookSub(): string {
  // On Windows "needs macOS 26" reads as an update to wait for.
  if (!glassSupported.value) return platformKind() === "windows" ? "Liquid Glass is only on a Mac, so this PC shows Classic." : "Liquid Glass needs macOS 26 or later.";
  if (lookPref.value === "liquid" && reduceTransparency.value) return "Classic while Reduce transparency is on in macOS.";
  if (lookPref.value === "liquid" && transparencyReduced.value) return "Classic while Reduce transparency is on in Mini.";
  if (lookPref.value === "liquid" && lowPowerMode.value) return "Classic while Low Power Mode is on.";
  if (lookPref.value === "liquid" && batterySaver.value) return "Classic while your battery is low.";
  return "Classic, or Liquid Glass.";
}

const MATERIAL_NAMES: Record<GlassMaterial, string> = { true: "True glass", frosted: "Frosted", mica: "Mica", tinted: "Tinted solid" };
/**
 * A small picture of what the sidebar is drawn as here: a striped wallpaper with the panel over it. Decorative; the
 * name beside it says the same in words.
 */
function MaterialPreview({ material }: { material: GlassMaterial }) {
  const panel: Record<GlassMaterial, Record<string, string>> = {
    true: { background: "color-mix(in srgb, var(--ground) 35%, transparent)", backdropFilter: "blur(2px) saturate(1.4)", WebkitBackdropFilter: "blur(2px) saturate(1.4)" },
    frosted: { background: "color-mix(in srgb, var(--ground) 60%, transparent)", backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)" },
    mica: { background: "color-mix(in srgb, var(--ground) 80%, var(--accent))" },
    tinted: { background: "color-mix(in srgb, var(--accent) 12%, var(--ground))" },
  };
  return (
    <span aria-hidden="true" data-material-preview={material} style={{ position: "relative", display: "inline-block", width: 56, height: 32, borderRadius: "var(--r-sm)", overflow: "hidden", boxShadow: "inset 0 0 0 1px var(--hair)", background: "repeating-linear-gradient(135deg, var(--accent) 0 6px, var(--ground) 6px 12px)" }}>
      <span style={{ position: "absolute", inset: "0 45% 0 0", borderRadius: "inherit", ...panel[material] }} />
    </span>
  );
}

/** "Glass on this machine": what Glass is drawn as here, and why when it could be more. */
export function GlassHereSetting() {
  const here = glassHere.value;
  return (
    <Setting id="glass-here" title="Glass on this machine" sub={here.label}
      help="Glass only promises what this machine can draw: true glass on macOS 26, the frosted sidebar on older macOS, Mica on Windows 11 and a tinted solid everywhere else. Reduce transparency and battery saver always turn it into a tinted solid."
      control={<div style={ROW}><MaterialPreview material={here.material} /><span>{MATERIAL_NAMES[here.material]}</span></div>} />
  );
}

/** The live contrast of the faintest chrome text, against the 4.5:1 it must keep. */
function ContrastMeter({ ratio }: { ratio: number }) {
  const shown = Math.floor(ratio * 10) / 10;
  // 1:1 at the left, 10:1 and up at the right: the part of the scale where readability changes.
  const at = (r: number) => `${Math.round(Math.min(1, Math.max(0, (r - 1) / 9)) * 100)}%`;
  const ok = ratio >= TEXT_MIN;
  return (
    <div style={ROW}>
      <div role="meter" aria-label="Sidebar text contrast" aria-valuemin={1} aria-valuemax={21} aria-valuenow={shown} aria-valuetext={`${shown} to 1`}
        style={{ position: "relative", width: 120, height: 6, borderRadius: "var(--r-2xs)", background: "var(--wash)" }}>
        <span style={{ position: "absolute", inset: 0, right: "auto", width: at(ratio), borderRadius: "var(--r-2xs)", background: ok ? "var(--ok-ink)" : "var(--warn-ink)" }} />
        <span aria-hidden="true" title="4.5 to 1" style={{ position: "absolute", top: -3, bottom: -3, left: at(TEXT_MIN), width: 2, background: "var(--ink)" }} />
      </div>
      <span class="mono">{shown.toFixed(1)}:1</span>
    </div>
  );
}

function contrastSub(): string {
  if (glassContrastMeasured.value) return "Sidebar and band text over your wallpaper, where it is busiest. It stays at 4.5:1 or better.";
  if (glassFog.value === "off") return "Fog is off, so the glass stays thick enough for any picture. This is the hardest case.";
  if (glassWallpaper.value) return "Mini has not measured this picture yet, so the glass stays thick enough for any picture. This is the hardest case.";
  return "Your desktop shows through and Mini cannot see it, so the glass stays thick enough for any picture. This is the hardest case.";
}

export function LookSetting() {
  const supported = glassSupported.value;
  return (
    <Setting id="look" title="Look" sub={lookSub()} help={`Classic is the Mini you know. Liquid Glass draws the sidebar, top bar and app surfaces as native glass over a wallpaper or your desktop. Mini shows Classic whenever ${systemName()} asks for less transparency.`}
      control={<fieldset disabled={!supported} style={{ ...FIELDSET, opacity: supported ? 1 : "var(--op-disabled)" }}>
        <Segmented<Look> kind="choice" label="Look" value={supported ? lookPref.value : "classic"} onChange={setLook} items={[{ value: "classic", label: "Classic" }, { value: "liquid", label: "Liquid Glass" }]} />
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
      <Field ariaLabel="Wallpaper path" mono width={220} placeholder="Path to a picture" value={draft} onInput={setDraft} onEnter={() => setGlassWallpaper(draft)} />
      <Button size="sm" disabled={draft.trim() === saved} onClick={() => setGlassWallpaper(draft)}>Use</Button>
      <Button size="sm" disabled={!saved && !draft} onClick={() => { setDraft(""); setGlassWallpaper(null); }}>Clear</Button>
    </div>
  );
}

function Slider({ label, value, max, unit, onInput }: { label: string; value: number; max: number; unit: string; onInput: (v: number) => void }) {
  return (
    <div style={ROW}>
      <Range ariaLabel={label} min={0} max={max} step={1} value={value} onInput={onInput} showValue={false} />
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
  // Simple first: the fine-tuning and the extra light sit under "More options", each open by itself once one of its values
  // is not the default.
  const tuned = glassClarity.value !== GLASS_DEFAULTS.clarity || glassFog.value !== GLASS_DEFAULTS.fog || glassMotion.value !== GLASS_DEFAULTS.motion
    || (tint !== "none" && glassTintStrength.value !== GLASS_DEFAULTS.tintStrength);
  const lit = preset !== "off";
  return (
    <>
      <SettingGroup title="Liquid Glass">
        <Setting id="glass-wallpaper" title="Wallpaper" sub="The picture behind the glass." help="Mini draws it behind its own windows only. Leave it empty to let your real desktop show through."
          control={<WallpaperControl />} />
        <Setting id="glass-style" title="Glass" sub="Regular frosts; Clear shows more behind it."
          control={<Segmented<GlassStyle> kind="choice" label="Glass" value={glassStyle.value} onChange={setGlassStyle} items={[{ value: "regular", label: "Regular" }, { value: "clear", label: "Clear" }]} />} />
        <Setting id="glass-contrast" title="Text contrast" sub={contrastSub()}
          control={<ContrastMeter ratio={glassContrast.value} />} />
        <Setting id="glass-tint" title="Tint" sub="Colour the glass."
          control={<Select<GlassTint> ariaLabel="Tint" width={220} value={tint} onChange={setGlassTint} options={[{ value: "none", label: "None" }, { value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "accent", label: "Accent" }]} />} />
        <MoreOptions name="glass-more" summary="More options · clarity, fog, tint strength, motion" open={tuned}>
        <Setting id="glass-clarity" title="Clarity" sub="How much of what is behind the glass shows through." help="At 100% the glass is as clear as it can be while every text stays readable over any picture. Lower frosts it further. Increase Contrast in macOS tints the glass more."
          control={<Slider label="Clarity" value={glassClarity.value} max={100} unit="%" onInput={setGlassClarity} />} />
        <Setting id="glass-fog" title="Fog" sub="Thicken by itself when text would get hard to read." help="With a measured wallpaper, Mini clears the glass where the picture is calm and thickens it where text would fall below 4.5:1. Each pane frame fogs over its own patch of the picture. What is inside a pane stays on solid surfaces. Clarity still sets how frosted the glass is."
          control={<Toggle label="Thicken by itself when text would get hard to read" on={glassFog.value === "auto"} onChange={(on) => setGlassFog(on ? "auto" : "off")} />} />
        {tint !== "none" && <Setting id="glass-tint-strength" title="Tint strength" sub="How much colour the glass takes."
          control={<Slider label="Tint strength" value={glassTintStrength.value} max={100} unit="%" onInput={setGlassTintStrength} />} />}
        <Setting id="glass-motion" title="Glass motion" sub="Reduced stops springs and pulses on glass." help="Mini also stops them whenever your Motion setting or macOS asks for reduced motion."
          control={<Segmented<GlassMotion> kind="choice" label="Glass motion" value={glassMotion.value} onChange={setGlassMotion} items={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }]} />} />
        </MoreOptions>
      </SettingGroup>
      <MoreOptions groups name="glass-light" summary="More options · extra light effects (reflections, rim, sheen, bloom)" open={lit}>
      <SettingGroup title="Extra light effects" sub="Mini uses Apple's glass as it is. These add light of our own on top. Off by default.">
        <Setting id="glass-reflection" title="Reflections" sub="Light on the glass edges and surface." help="Reference matches the look Liquid Glass was designed against. Moving a slider below makes your own mix."
          control={<Segmented<ReflectionPreset | "custom"> kind="choice" label="Reflections" value={preset} onChange={pickPreset} items={presets} />} />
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
      </MoreOptions>
    </>
  );
}
