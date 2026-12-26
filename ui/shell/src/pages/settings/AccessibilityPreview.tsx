// Settings › Appearance › Accessibility (labs.a11ypreview, docs/design/mini-vision/settings.html#access). Each choice here
// first redraws the real shell (this page, the sidebar, the panes and app frames) as a preview, with the numbers that changed
// measured on a sample of the real UI. Apply keeps it; Put back, Escape, leaving the page or a minute without Apply puts the
// kept settings back. After Apply, "Put back how it was" undoes it in one step for 10 minutes.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, onTextSize, Pill, Segmented, TEXT_SIZES, useMakesRoom, type TextSize } from "@mini/kit";
import { colorFilterPref, contrastPref, targetsPref, transparencyPref, type ColorFilter, type Contrast, type Targets, type Transparency } from "../../state/appearance";
import { motionPref } from "../../state/store";
import {
  VISIONS, changedFields, describeChanges, diffMeasures, effectiveMotion, formatCountdown, hasKeepable, motionDraft,
  type A11yField, type A11ySettings, type Vision,
} from "../../state/a11yPreview";
import {
  a11yApplied, a11yPreview, applyA11yPreview, committedA11y, measureA11ySample, previewA11y, putBackApplied, putBackPreview, setA11yMeasure,
} from "../../state/a11yPreviewStore";
import { MoreOptions, Setting, SettingGroup } from "./SettingsUi";
import "./a11yPreview.css";

/** Whether the OS asks for reduced motion now (Mini's own choice set aside). */
function useOsReduced(): boolean {
  const q = () => { try { return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const [v, setV] = useState(q);
  useEffect(() => {
    const m = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const f = () => setV(q());
    m?.addEventListener?.("change", f);
    return () => m?.removeEventListener?.("change", f);
  }, []);
  return v;
}

/** The kept settings, live (another window, a Look or sync can change them). */
function useCommitted(): A11ySettings {
  const [, bump] = useState(0);
  useEffect(() => { const off = onTextSize(() => bump((n) => n + 1)); return () => { off(); }; }, []);
  void motionPref.value; void transparencyPref.value; void contrastPref.value; void targetsPref.value; void colorFilterPref.value;
  return committedA11y();
}

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

const PREVIEWING = "Previewing on Mini, not kept yet.";

export function AccessibilityGroup() {
  const sample = useRef<HTMLDivElement>(null);
  const committed = useCommitted();
  const osReduced = useOsReduced();
  const p = a11yPreview.value;
  const applied = a11yApplied.value;
  const now = useNow(!!p || !!applied);
  const shown = p?.draft ?? committed;
  const from = p?.from ?? committed;
  const changed = new Set<A11yField>(p ? changedFields(p.from, p.draft) : []);

  useEffect(() => {
    setA11yMeasure(() => (sample.current ? measureA11ySample(sample.current) : {}));
    return () => { setA11yMeasure(null); putBackPreview("left"); };
  }, []);

  const sub = (f: A11yField, idle: string) => (changed.has(f) ? PREVIEWING : idle);
  const motionShown = effectiveMotion(shown.motion, osReduced);
  const rows = diffMeasures(p?.before ?? {}, p?.after ?? {});
  const putBackOpen = !!applied && now <= applied.until && !p;

  // The bar comes in at the foot with the first choice, and what is under the card goes down for it.
  const form = useRef<HTMLFormElement>(null);
  useMakesRoom(form, p ? "previewing" : putBackOpen ? "kept" : "", ":scope > .a11y-bar");

  // Simple first: the rarer ones wait under More options, which opens by itself once one is set or being tried.
  const rareSet = shown.transparency !== "system" || shown.targets !== "default" || shown.filter !== "none" || shown.vision !== "none";
  return (
    <SettingGroup id="accessibility" title="Accessibility" sub="You see each change first. Press Apply to keep it.">
      <form ref={form} class="a11y" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Escape" && a11yPreview.peek()) { e.stopPropagation(); putBackPreview("asked"); } }}>
        <Setting id="text-size" title="Text size" sub={sub("textSize", "Makes Mini's text smaller or larger.")} help="Small is 90 %, Large 115 % and Larger 130 % of Mini's text; rows and buttons grow with it. It is kept on this device."
          control={<Segmented<TextSize> kind="choice" label="Text size" value={shown.textSize} onChange={(v) => previewA11y({ textSize: v })} items={TEXT_SIZES.map((s) => ({ value: s.id, label: s.label }))} />} />
        <Setting id="motion" title="Motion" sub={sub("motion", "Reduced keeps fades, drops movement.")} help="Reduced keeps fades and drops movement, pulses and shimmer. Mini starts from your system's Reduce motion setting. App frames follow the preview too."
          control={<Segmented<"full" | "reduced" | "off"> kind="choice" label="Motion" value={motionShown} onChange={(v) => previewA11y({ motion: motionDraft(from.motion, v, osReduced) })} items={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }, { value: "off", label: "Off" }]} />} />
        <Setting id="contrast" title="Increase contrast" sub={sub("contrast", "Stronger borders and secondary text.")} help="Hairlines, borders and secondary text get stronger, glass turns solid and focus rings get thicker. On also when your system's Increase contrast is on."
          control={<Segmented<Contrast> kind="choice" label="Increase contrast" value={shown.contrast} onChange={(v) => previewA11y({ contrast: v })} items={[{ value: "system", label: "System" }, { value: "more", label: "On" }]} />} />
        <MoreOptions name="a11y-more" summary="More options · bigger buttons, less transparency, colour" open={rareSet}>
        <Setting id="transparency" title="Reduce transparency" sub={sub("transparency", "Menus, the command bar and glass turn solid.")} help="System follows your system's Reduce transparency. On always turns them solid. Off keeps the glass even when your system's Reduce transparency is on."
          control={<Segmented<Transparency> kind="choice" label="Reduce transparency" value={shown.transparency} onChange={(v) => previewA11y({ transparency: v })} items={[{ value: "system", label: "System" }, { value: "reduced", label: "On" }, { value: "full", label: "Off" }]} />} />
        <Setting id="targets" title="Bigger targets" sub={sub("targets", "Finger-sized buttons and rows, even with a mouse.")} help="Buttons, rows, fields and segmented controls grow to 40 to 48 px, as they already do for touch. It wins over Compact density."
          control={<Segmented<Targets> kind="choice" label="Bigger targets" value={shown.targets} onChange={(v) => previewA11y({ targets: v })} items={[{ value: "default", label: "Off" }, { value: "large", label: "On" }]} />} />
        <Setting id="color-filter" title="Colour filter" sub={sub("filter", "Draw all of Mini, apps included, in greyscale.")} help="Greyscale takes the colour out of every pane and app frame. Status words and icons stay, so nothing depends on colour alone."
          control={<Segmented<ColorFilter> kind="choice" label="Colour filter" value={shown.filter} onChange={(v) => previewA11y({ filter: v })} items={[{ value: "none", label: "Off" }, { value: "greyscale", label: "Greyscale" }]} />} />
        <Setting id="color-vision" title="Check colour vision" sub={sub("vision", "See Mini as someone colour-blind does. A check, never kept.")} help="A simulation for checking, not a correction: Apply never keeps it, and it ends with the preview. Matrices from Machado, Oliveira and Fernandes (2009), at full strength."
          control={<Segmented<Vision> kind="choice" label="Check colour vision" value={shown.vision} onChange={(v) => previewA11y({ vision: v })} items={VISIONS.map((v) => ({ value: v.id, label: v.label }))} />} />
        </MoreOptions>

        <div class="a11y-sample" ref={sample} data-m="hair" aria-hidden="true">
          <div class="a11y-sample-head"><span data-m="text">Plan for Thursday</span><span class="a11y-sample-app">Notes</span></div>
          <p class="a11y-sample-muted" data-m="muted">Edited 4 minutes ago. Shared with the design room.</p>
          <div class="a11y-sample-status">
            <Pill kind="ok" icon="check">Saved</Pill>
            <Pill kind="warn" icon="warn">Needs you</Pill>
            <Pill kind="danger" icon="danger">Failed</Pill>
          </div>
          <div data-m="glass" class="a11y-sample-glass" style={{ background: "var(--mat-regular)", backdropFilter: "var(--mat-regular-filter)", WebkitBackdropFilter: "var(--mat-regular-filter)", border: "var(--bw) solid var(--hair2)", borderRadius: "var(--r-md)", padding: "var(--sp-1) var(--sp-2)", fontSize: "var(--fs-sm)", color: "var(--ink)" }}>Menu and palette glass</div>
          <div class="a11y-sample-acts">
            <span data-m="target" class="a11y-target"><Button kind="primary" tabIndex={-1}>Share</Button></span>
            <Button tabIndex={-1}>Cancel</Button>
          </div>
        </div>

        {p && (
          <section class="a11y-bar" aria-label="Accessibility preview">
            <div class="a11y-bar-what">
              <strong>Previewing:</strong> {describeChanges(p.from, p.draft, osReduced)}.
              <span class="a11y-bar-time"> Puts itself back in {formatCountdown(p.endsAt - now)}.</span>
            </div>
            {rows.length > 0 && (
              <dl class="a11y-bar-nums" aria-label="What changed">
                {rows.map((r) => <div key={r.id} data-row={r.id}><dt>{r.label}</dt><dd>{r.from} → {r.to}</dd></div>)}
              </dl>
            )}
            {!hasKeepable(p.from, p.draft) && <p class="a11y-bar-note">A colour-vision check is a look only: there is nothing to keep.</p>}
            <div class="a11y-bar-acts">
              <Button onClick={() => putBackPreview("asked")}>Put back</Button>
              <Button kind="primary" disabled={!hasKeepable(p.from, p.draft)} onClick={() => applyA11yPreview()}>Apply</Button>
            </div>
          </section>
        )}
        {putBackOpen && applied && (
          <section class="a11y-bar a11y-bar-kept" aria-label="Accessibility kept">
            <div class="a11y-bar-what"><strong>Kept:</strong> {describeChanges(applied.from, applied.to, osReduced)}.</div>
            <div class="a11y-bar-acts"><Button onClick={() => putBackApplied()}>Put back how it was</Button></div>
          </section>
        )}
      </form>
    </SettingGroup>
  );
}
