// BLD-01: the theme maker. Describe a theme (or paste a link to a site you like), see a small Mini window painted with it, say
// "warmer" to try another way, then Apply to Mini. No ids or JSON are shown; the colours are data, so the preview paints inline.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, ChipGroup, Field, Segmented } from "@mini/kit";
import { defaultFetchPage, makeTheme, toPackFile, type MadeTheme } from "../core/themeMake";
import type { HostModel } from "../core/app/model";
import "./ThemeMaker.css";

type Mode = "light" | "dark";
type Sent = "idle" | "sending" | "applied" | "error";

/** Something to start from, in plain words; a press only fills the field. */
const IDEAS = ["Warm paper with brown ink", "Calm sea blue", "Soft green, like a garden"] as const;

export function ThemeMaker({ model, theme: initialMode = "light", onTheme }: {
  model?: HostModel | null;
  theme?: Mode;
  onTheme?: (f: (t: Mode) => void) => void;
}) {
  const [ask, setAsk] = useState("");
  const [made, setMade] = useState<MadeTheme | null>(null);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [sent, setSent] = useState<Sent>("idle");
  const [note, setNote] = useState<string | undefined>();
  const [refining, setRefining] = useState(false);
  const live = useRef(true);

  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { onTheme?.((t) => { if (live.current) setMode(t); }); }, []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== window.parent) return;
      const d = e.data as { type?: string; ok?: boolean; error?: string } | null;
      if (!d || d.type !== "mini.builder.theme.result") return;
      if (d.ok) { setSent("applied"); setNote(undefined); }
      else { setSent("error"); setNote(d.error || "Mini could not use this theme."); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);

  const make = async () => {
    const text = ask.trim();
    if (!text || busy) return;
    if (!model) { setError("Making a theme needs Mini's AI model. Open Builder inside Mini."); return; }
    setBusy(true); setError(undefined); setSent("idle"); setNote(undefined);
    try {
      const r = await makeTheme({ model, fetchPage: defaultFetchPage }, text, refining && made ? made : undefined);
      if (!live.current) return;
      if (r.ok) { setMade(r.theme); setRefining(false); setAsk(""); }
      else setError(r.error);
    } catch (e) { if (live.current) setError((e as Error).message || "Could not make a theme. Try again."); }
    finally { if (live.current) setBusy(false); }
  };

  const apply = () => {
    if (!made) return;
    if (window.parent === window) { setSent("error"); setNote("Open Builder inside Mini to apply it."); return; }
    setSent("sending"); setNote(undefined);
    window.parent.postMessage({ type: "mini.builder.theme", pack: toPackFile(made) }, "*");
  };

  const saveFile = () => {
    if (!made) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(toPackFile(made).theme, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = "theme.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const t = made ? made[mode] : null;
  // A theme's radius is a scale on Mini's own corners (0 sharp, 1 as now, 2 very round), not a number of pixels.
  const corner = (size: "sm" | "lg") => `calc(var(--r-${size}) * ${made?.radius ?? 1})`;
  return (
    <div class="stack" data-testid="start-theme">
      <Field label={made ? "Change this theme" : "Your theme"} value={ask} autoFocus
        placeholder={made ? "Say what to change, like warmer" : "Describe a theme, or paste a link to a site you like"}
        onInput={(v) => { setAsk(v); setError(undefined); }} onEnter={() => void make()} />
      {!made && !ask && !busy && (
        <ChipGroup label="Theme ideas">
          {IDEAS.map((idea) => <Chip key={idea} onClick={() => setAsk(idea)}>{idea}</Chip>)}
        </ChipGroup>
      )}
      {(!made || ask.trim()) && (
        <div class="row-gap">
          <Button kind="primary" disabled={!ask.trim() || busy} onClick={() => void make()}>{made ? "Change it" : "Make theme"}</Button>
        </div>
      )}
      {busy && <p class="muted small" role="status">Making your theme…</p>}
      {error && <Banner class="note" tone="warn" role="alert">{error}</Banner>}
      {made && t && (
        <div class="stack" data-testid="theme-preview">
          <div class="row-gap">
            <b>{made.name}</b><span class="grow" />
            <Segmented label="Preview" value={mode} onChange={setMode} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
          </div>
          {/* style-ok: the preview is painted with the made theme's own colours, which are data */}
          <div class="tm-preview" aria-hidden="true" style={{ background: t.ground, color: t.ink }}>
            <div class="tm-rail" style={{ background: t.wash }}>
              <span class="tm-bar" style={{ background: t.accent }} />
              <span class="tm-bar" style={{ background: t.muted }} />
              <span class="tm-bar" style={{ background: t.faint }} />
            </div>
            <div class="tm-main">
              <div class="tm-card" style={{ background: t.raised, boxShadow: `inset 0 0 0 1px ${t.hair}`, borderRadius: corner("lg") }}>
                <b>Good morning</b>
                <span style={{ color: t.muted }}>Here is what is next.</span>
                <span class="tm-field tm-card" style={{ background: t.field, borderRadius: corner("sm"), color: t.faint }}>Search</span>
                <span class="tm-btn" style={{ background: t.accent, color: t["on-accent"], borderRadius: corner("sm") }}>Continue</span>
              </div>
            </div>
          </div>
          <div class="row-gap">
            <button type="button" class="btn" disabled={busy} onClick={() => { setRefining(true); setAsk(""); }}>Try another way</button>
            <button type="button" class="btn primary" disabled={busy || sent === "sending" || sent === "applied"} onClick={apply}>
              {sent === "sending" ? "Applying…" : "Apply to Mini"}
            </button>
            <span class="grow" />
            <button type="button" class="btn link small" onClick={saveFile}>Save as file</button>
          </div>
          {sent === "applied" && <p class="muted small" role="status">Applied. You'll find it in Settings › Appearance with your other themes.</p>}
          {sent === "error" && note && <Banner class="note" tone="warn" role="alert">{note}</Banner>}
        </div>
      )}
    </div>
  );
}
