// The Issues tab's Background AI block: the switch (with a consent step that shows the model and its price), the model
// Mini suggests (applied only when the person presses Use), and a preview of the digest a background read would send.
// Nothing here calls a model: that is the person's own press, on a run (Diagnose.tsx).
import { Button, Select, Toggle } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Controller, UiState } from "./controller";
import { useCtl } from "./parts";
import {
  consentText, dropText, noModelWords, PREVIEW_INTRO, previewNoneWords, SETTINGS_PAGE_NOTE, SWITCH_NOTE, SWITCH_TITLE, spendLine, type BackgroundModelView,
} from "./backgroundWords";
import type { BackgroundPreview } from "./uiState";
import { SpendPace } from "./SpendPace";

const CHOOSE_FIRST = "Choose a model first.";
const NOT_SAVED = "Could not save that.";

/** Whether this controller offers the slice at all (a controller built before it, or a test double, does not). */
const offered = (c: Controller): boolean => typeof c.loadBackgroundAi === "function";

/** Today's background spend, one line at the top of the tab; absent until the slice is read. */
export function SpendLine({ c, s }: { c: Controller; s: UiState }) {
  const b = s.background;
  if (!offered(c) || !b || b.loading) return null;
  return (
    <>
      <div role="status" class="muted">{spendLine(b.usedUsd, b.capUsd)}</div>
      <SpendPace c={c} usedUsd={b.usedUsd} capUsd={b.capUsd} />
    </>
  );
}

function Preview({ p }: { p: BackgroundPreview }) {
  if (p.state === "failed") return <div class="muted">Could not build a preview.</div>;
  if (p.state === "none") return <div class="muted">{previewNoneWords[p.reason]}</div>;
  return (
    <div style={{ display: "grid", gap: "var(--sp-2)" }}>
      <div class="muted">{PREVIEW_INTRO}</div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      {/* biome-ignore lint/a11y/useSemanticElements: a pre keeps the digest's line breaks; the region role names it. */}
      <pre role="region" aria-label="Digest preview" tabIndex={0} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>{p.text}</pre>
      <div class="muted">about {p.approxTokens} tokens · {dropText(p.dropped)}</div>
    </div>
  );
}

export function BackgroundAi({ c, s }: { c: Controller; s: UiState }) {
  type Consent = { terms: string };
  const [confirming, paintConsent] = useState<Consent>();
  const consent = useRef<Consent>();
  const setConsent = (review?: Consent) => {
    consent.current = review;
    paintConsent(review);
  };
  const [note, setNote] = useState<string | undefined>(undefined);
  const [pick, setPick] = useState<string | undefined>(undefined);
  const modelArea = useRef<HTMLDivElement>(null);
  const ready = offered(c);
  useEffect(() => {
    if (ready) void c.loadBackgroundAi().catch(() => undefined);
  }, [c, ready]);
  const b = s.background;
  const terms = ready && b?.chosen && !b.on && !b.loading
    ? JSON.stringify([b.chosen.key, b.chosen.label, b.chosen.rates, b.chosen.call, b.capUsd]) : undefined;
  useLayoutEffect(() => () => { consent.current = undefined; }, [c, terms]);
  if (!ready || !b) return null;
  const reviewed = confirming && confirming === consent.current && confirming.terms === terms;

  const save = async (on: boolean) => {
    const r = await c.setBackgroundAi(on).catch(() => "failed" as const);
    setNote(r === "needs_model" ? CHOOSE_FIRST : r === "failed" ? NOT_SAVED : undefined);
  };
  const flip = () => {
    if (b.on) return void save(false);
    if (terms) { setNote(undefined); setConsent({ terms }); return; }
    setNote(CHOOSE_FIRST);
    // With nothing to pick from there is no control to land on: the area itself takes focus, so its words are read out.
    const area = modelArea.current;
    (area?.querySelector<HTMLElement>("select, button") ?? area)?.focus();
  };
  const use = async (key: string) => {
    const ok = await c.chooseBackgroundModel(key).catch(() => false);
    setNote(ok ? undefined : NOT_SAVED);
  };
  const preview = () => void c.previewBackgroundDigest().catch(() => setNote("Could not build a preview."));

  const suggestion: BackgroundModelView | undefined = b.options.find((o) => o.key === pick) ?? b.options[0];
  const alert = note ?? (b.failed === "save" ? NOT_SAVED : undefined);
  return (
    <section style={{ display: "grid", gap: "var(--sp-2)", marginTop: "var(--sp-4)" }}>
      <h3 class="cap">Background AI</h3>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <Toggle on={b.on} label={SWITCH_TITLE} onChange={flip} />
        <span>{SWITCH_TITLE}</span>
      </div>
      <div class="muted">{SWITCH_NOTE}</div>
      <div ref={modelArea} tabIndex={-1} style={{ display: "grid", gap: "var(--sp-2)" }}>
        {b.loading ? <div class="muted">Loading…</div> : null}
        {!b.loading && b.chosen ? <div>Model: {b.chosen.label} · {b.chosen.rates} · {b.chosen.call}</div> : null}
        {!b.loading && !b.chosen && b.chosenProblem ? <div class="muted">{noModelWords[b.chosenProblem]}</div> : null}
        {!b.loading && !b.chosen && suggestion ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" }}>
            <span>Mini would suggest {suggestion.label} · {suggestion.call}.</span>
            <Select ariaLabel="Model" value={suggestion.key} options={b.options.map((o) => ({ value: o.key, label: o.label }))} onChange={setPick} />
            <Button size="sm" onClick={() => void use(suggestion.key)}>{`Use ${suggestion.label}`}</Button>
          </div>
        ) : null}
        {!b.loading && !b.chosen && !b.chosenProblem && !suggestion ? <div class="muted">{noModelWords.none_known}</div> : null}
      </div>
      {confirming && !reviewed && <p role="status">The Background AI settings changed. Open the switch again to review them.</p>}
      {reviewed && b.chosen ? (
        <div style={{ display: "grid", gap: "var(--sp-2)" }}>
          <div>{consentText(b.chosen, b.capUsd)}</div>
          <div style={{ display: "flex", gap: "var(--sp-2)" }}>
            <Button size="sm" kind="primary" onClick={() => {
              if (consent.current !== confirming) return;
              setConsent();
              void save(true);
            }}>Turn on</Button>
            <Button size="sm" kind="ghost" onClick={() => setConsent()}>Cancel</Button>
          </div>
        </div>
      ) : null}
      <div><Button size="sm" kind="ghost" onClick={preview}>Preview a digest</Button></div>
      {b.preview ? <Preview p={b.preview} /> : null}
      {alert ? <div role="alert" class="muted">{alert}</div> : null}
    </section>
  );
}

/** The Settings-page surface: the live spend line and where to change things. Read-only: the host does not let a surface token save settings. */
export function BackgroundSettingsPage({ c }: { c: Controller }) {
  const s = useCtl(c);
  useEffect(() => {
    if (offered(c)) void c.loadBackgroundAi().catch(() => undefined);
  }, [c]);
  return (
    <div class="ag-main ag-bg-page">
      <h3 class="cap">Background AI</h3>
      <SpendLine c={c} s={s} />
      <p class="muted">{SETTINGS_PAGE_NOTE}</p>
    </div>
  );
}
