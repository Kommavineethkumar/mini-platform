// BLD-01: start something new. "What are you making?" (App, Add-on, Theme, Widget), then "Name your …" with Create. App and
// Widget are made here from the starter blueprints, as a project of their own; the one open now is kept. An add-on and a theme are
// not made in Builder, and the start says where they are made. A theme is made here: described, previewed, applied to Mini.
import { useState } from "preact/hooks";
import { Banner, Field, Icon, Sheet } from "@mini/kit";
import { KINDS, addonCommand, checkName, draftForKind, kindInfo, starterFor, type MakeKind } from "../core/kinds";
import { blueprint } from "../core/blueprints";
import { uniqueId } from "../core/visual";
import type { Draft } from "../core/types";
import { CopyButton } from "./CopyButton";
import { ThemeMaker } from "./ThemeMaker";
import type { HostModel } from "../core/app/model";

const ICON: Record<MakeKind, string> = { app: "window", addon: "puzzle", theme: "star", widget: "layers" };

export function StartNew({ draft, onCreate, onClose, model, themeNow, onTheme }: {
  draft: Draft;
  /** Opens the new draft (App's applyDrafted). False when it could not, because the project changed meanwhile. */
  onCreate: (next: Draft, base: Draft) => Promise<boolean>;
  onClose: () => void;
  /** The AI model and theme of the host, for the theme maker. Absent outside Mini. */
  model?: HostModel | null;
  themeNow?: "light" | "dark";
  onTheme?: (f: (t: "light" | "dark") => void) => void;
}) {
  const [kind, setKind] = useState<MakeKind | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const info = kind ? kindInfo(kind) : null;
  const made = info?.made === "builder";

  const create = async () => {
    if (!kind || !made || busy) return;
    const checked = checkName(name);
    if (checked.error) { setError(checked.error); return; }
    setBusy(true); setFailed(undefined);
    try {
      const next = draftForKind(kind as "app" | "widget", checked.name, draft, uniqueId());
      if (await onCreate(next, draft)) onClose();
      else setFailed("The project changed while this was open. Close it and start again.");
    } catch (e) { setFailed((e as Error).message || "Could not create it."); }
    finally { setBusy(false); }
  };

  const footer = !kind ? (
    <div class="row-gap"><span class="grow" /><button type="button" class="btn" onClick={onClose}>Cancel</button></div>
  ) : (
    <div class="row-gap">
      <span class="grow" />
      <button type="button" class="btn" disabled={busy} onClick={() => { setKind(null); setError(undefined); setFailed(undefined); }}>Back</button>
      {made && <button type="button" class="btn primary" disabled={busy} onClick={() => void create()}>{busy ? "Creating…" : "Create"}</button>}
      {!made && <button type="button" class={kind === "theme" ? "btn" : "btn primary"} onClick={onClose}>Done</button>}
    </div>
  );

  return (
    <Sheet title={kind === "theme" ? "Make a theme" : info ? `Name your ${info.title.toLowerCase()}` : "What are you making?"} sub={kind ? undefined : "Make an app, add-on, theme or widget."}
      onClose={busy ? undefined : onClose} scrim width={480} footer={footer}>
      {!kind ? (
        <ul class="kinds" aria-label="What are you making?">
          {KINDS.map((k) => (
            <li key={k.id}>
              <button type="button" class="kind" onClick={() => { setKind(k.id); setError(undefined); }}>
                <span class="bp-tile"><Icon name={ICON[k.id]} size={16} /></span>
                <span class="bp-text"><b>{k.title}</b><span class="muted">{k.sub}</span></span>
              </button>
            </li>
          ))}
        </ul>
      ) : kind === "theme" ? (
        <ThemeMaker model={model} theme={themeNow} onTheme={onTheme} />
      ) : (
        <div class="stack">
          <Field label="Name" value={name} placeholder={kind === "widget" ? "Focus today" : "Focus timer"} autoFocus error={error}
            onInput={(v) => { setName(v); setError(undefined); }} onEnter={() => void create()} />
          {kind === "addon" ? (
            <div class="stack" data-testid="start-addon">
              <p class="muted small">An add-on puts a panel inside another app, so it starts from the terminal, not in Builder. Run this, then link the folder in Settings › Developer:</p>
              <pre class="code mono ro">{addonCommand(name)}</pre>
              <div class="row-gap"><CopyButton text={() => addonCommand(name)} label="Copy the command" word="Copy command" /></div>
            </div>
          ) : (
            <p class="muted small">
              {kind === "widget" ? "A widget on its own, from" : "Starts from"} the {blueprint(starterFor(kind, draft.blueprint)).title} starter. It opens as a new project; what is open now is kept.
            </p>
          )}
          {failed && <Banner class="note" tone="warn" role="alert">{failed}</Banner>}
        </div>
      )}
    </Sheet>
  );
}
