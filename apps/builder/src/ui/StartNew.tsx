// BLD-01: start something new. "What are you making?" (App, Add-on, Theme, Widget, Agent setup, Board kit, Live card).
// App, Add-on, Widget and Agent setup are made right here as projects of their own; the one open now is kept. A theme is made
// here: described, previewed, applied to Mini.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Field, Icon, Select, Sheet } from "@mini/kit";
import type { AddonTarget } from "../core/addonApp";
import { AGENT_SETUP, BOARD_KIT, KINDS, LIVE_CARD, checkName, draftForKind, kindInfo, starterFor, startersFor, type MakeKind } from "../core/kinds";
import { blueprint } from "../core/blueprints";
import { uniqueId } from "../core/visual";
import type { Draft } from "../core/types";
import type { AddonMakerHandle } from "./AddonMaker";
import type { AgentSetupMakerHandle } from "./AgentSetupMaker";
import { LiveCardStart } from "./LiveCardStart";
import { ThemeMaker } from "./ThemeMaker";
import type { liveCardTarget } from "../core/liveCard";
import type { HostModel } from "../core/app/model";
import type { KitShelf } from "../core/kitShelf";
import type { KitTeam } from "../core/kitTeam";
import type { SavedTheme } from "../core/themeStore";
import type { WorkBlueprint } from "@mini/sdk";

const ICON: Record<MakeKind, string> = { app: "window", addon: "puzzle", theme: "star", widget: "layers", agentsetup: "sliders", boardkit: "grid", livecard: "eye" };

export function StartNew({ draft, onCreate, onClose, model, themeNow, onTheme, boardKits, liveCard, addonTargets, initialKind = null, initialTarget, initialThemeId, initialBlueprint, savedThemes }: {
  draft: Draft;
  /** Opens the new draft (App's applyDrafted). False when it could not, because the project changed meanwhile. */
  onCreate: (next: Draft, base: Draft) => Promise<boolean>;
  onClose: () => void;
  /** The AI model and theme of the host, for the theme maker. Absent outside Mini. */
  model?: HostModel | null;
  themeNow?: "light" | "dark";
  onTheme?: (f: (t: "light" | "dark") => void) => void;
  /** Labs, Board kits: Canvas's kits, or null where there are none, and the team's. `off`: the switch is off, and then this start offers them only while boards are still drawn with one, so that a person can stop it. */
  boardKits?: { shelf: KitShelf | null; team?: () => Promise<KitTeam | null>; off?: boolean };
  /** Labs, Live cards for websites: opens the Browser to make one. Absent while the switch is off. */
  liveCard?: (target: ReturnType<typeof liveCardTarget>) => void;
  /** Available Mini host extension points for AddonMaker (command bar, Editor, and any other installed apps declaring extensionPoints). */
  addonTargets?: readonly AddonTarget[];
  /** Open straight onto a specific maker (deep link from Mini's Shell, Settings, Library or Agent, or offline Agent setup). */
  initialKind?: MakeKind | null;
  /** Optional target app/point when opening directly into AddonMaker. */
  initialTarget?: { app?: string; point?: string };
  /** Optional saved theme id to pre-select when opening directly into ThemeMaker. */
  initialThemeId?: string;
  /** Optional WorkBlueprint from Canvas or Creative to prefill AgentSetupMaker. */
  initialBlueprint?: WorkBlueprint | null;
  /** Themes saved in Builder (e.g. made via Agent's builder.theme.create.v1) for one-click preview & Apply. */
  savedThemes?: () => Promise<SavedTheme[]>;
}) {
  const [kind, setKind] = useState<MakeKind | null>(initialKind ?? null);
  const [name, setName] = useState("");
  /** The template picked here; until then the one that fits the project open now. */
  const [template, setTemplate] = useState<string | null>(null);
  const from = kind === "app" || kind === "widget" ? starterFor(kind, template ?? draft.blueprint) : draft.blueprint;
  const [error, setError] = useState<string | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const info = kind ? kindInfo(kind) : null;
  const made = info?.made === "builder";
  const [inUse, setInUse] = useState(false);
  // The sheet hands the keyboard over only as it opens; the Name field comes a step later, so it takes the keyboard itself.
  const form = useRef<HTMLDivElement>(null);
  const setupMaker = useRef<AgentSetupMakerHandle | null>(null);
  const addonMaker = useRef<AddonMakerHandle | null>(null);
  useEffect(() => { if (kind && kind !== "agentsetup" && kind !== "addon") form.current?.querySelector("input")?.focus(); }, [kind]);
  useEffect(() => {
    if (!boardKits?.off || !boardKits.shelf) return;
    let live = true;
    boardKits.shelf.inUse().then((on) => { if (live && on) setInUse(true); }, () => { /* no Canvas, no kit */ });
    return () => { live = false; };
  }, []);
  const [kitMod, setKitMod] = useState<typeof import("./KitMaker") | null>(null);
  useEffect(() => {
    if (kind !== "boardkit" || kitMod) return;
    let live = true;
    import("./KitMaker").then((m) => { if (live) setKitMod(m); }, () => { if (live) setFailed("The kit maker did not open. Go back and try again."); });
    return () => { live = false; };
  }, [kind]);
  const [setupMod, setSetupMod] = useState<typeof import("./AgentSetupMaker") | null>(null);
  useEffect(() => {
    if (kind !== "agentsetup" || setupMod) return;
    let live = true;
    import("./AgentSetupMaker").then((m) => { if (live) setSetupMod(m); }, () => { if (live) setFailed("The Agent setup maker did not open. Go back and try again."); });
    return () => { live = false; };
  }, [kind]);
  const [addonMod, setAddonMod] = useState<typeof import("./AddonMaker") | null>(null);
  useEffect(() => {
    if (kind !== "addon" || addonMod) return;
    let live = true;
    import("./AddonMaker").then((m) => { if (live) setAddonMod(m); }, () => { if (live) setFailed("The add-on maker did not open. Go back and try again."); });
    return () => { live = false; };
  }, [kind]);

  const create = async () => {
    if (!kind || !made || busy) return;
    if (kind === "agentsetup") { await setupMaker.current?.create(); return; }
    if (kind === "addon") { await addonMaker.current?.create(); return; }
    const checked = checkName(name);
    if (checked.error) { setError(checked.error); return; }
    setBusy(true); setFailed(undefined);
    try {
      const next = draftForKind(kind as "app" | "widget", checked.name, { ...draft, blueprint: from }, uniqueId());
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
      {made && <button type="button" class="btn primary" disabled={busy || (kind === "agentsetup" && !setupMod) || (kind === "addon" && !addonMod)} onClick={() => void create()}>{busy ? "Creating…" : "Create"}</button>}
      {!made && kind !== "livecard" && <button type="button" class="btn" onClick={onClose}>Done</button>}
    </div>
  );

  return (
    <Sheet
      title={kind === "boardkit" ? "Board kit" : kind === "agentsetup" ? "Agent setup" : kind === "addon" ? "Make an add-on" : kind === "theme" ? "Make a theme" : kind === "livecard" ? "Make a live card" : info ? `Name your ${info.title.toLowerCase()}` : "What are you making?"}
      sub={kind === "boardkit" ? "Colours, words, objects and scenes for the boards your agents draw" : kind === "agentsetup" ? "Stages, live controls and a Canvas board kit for how the Agent works" : kind === "addon" ? "Add commands to Mini's command bar, Editor, or another app" : kind ? undefined : "Make an app, add-on, theme, widget or Agent setup."}
      onClose={busy ? undefined : onClose}
      scrim
      width={kind === "boardkit" ? 1080 : kind === "agentsetup" || kind === "addon" ? 900 : 480}
      footer={footer}>
      {!kind ? (
        <ul class="kinds" aria-label="What are you making?">
          {[...KINDS, AGENT_SETUP, ...(boardKits && !boardKits.off ? [BOARD_KIT] : inUse ? [{ ...BOARD_KIT, sub: "One is in use on new boards" }] : []), ...(liveCard ? [LIVE_CARD] : [])].map((k) => (
            <li key={k.id}>
              <button type="button" class="kind" onClick={() => { setKind(k.id); setError(undefined); setFailed(undefined); }}>
                <span class="bp-tile"><Icon name={ICON[k.id]} size={16} /></span>
                <span class="bp-text"><b>{k.title}</b><span class="muted">{k.sub}</span></span>
              </button>
            </li>
          ))}
        </ul>
      ) : kind === "theme" ? (
        <ThemeMaker model={model} theme={themeNow} onTheme={onTheme} savedThemes={savedThemes} initialThemeId={initialThemeId} />
      ) : kind === "livecard" ? (
        liveCard && <LiveCardStart open={liveCard} onDone={onClose} />
      ) : kind === "boardkit" ? (
        kitMod ? <kitMod.KitMaker model={model} shelf={boardKits?.shelf} {...(boardKits?.team && !boardKits.off ? { team: boardKits.team } : {})} theme={themeNow} onTheme={onTheme} />
          : failed ? <Banner class="note" tone="warn" role="alert">{failed}</Banner> : <p class="muted small" role="status">Opening the kit maker…</p>
      ) : kind === "agentsetup" ? (
        setupMod ? <setupMod.AgentSetupMaker draft={draft} onCreate={onCreate} onClose={onClose} shelf={boardKits?.shelf} theme={themeNow} onBusy={setBusy} handleRef={setupMaker} initialBlueprint={initialBlueprint} />
          : failed ? <Banner class="note" tone="warn" role="alert">{failed}</Banner> : <p class="muted small" role="status">Opening the Agent setup maker…</p>
      ) : kind === "addon" ? (
        addonMod ? <addonMod.AddonMaker draft={draft} onCreate={onCreate} onClose={onClose} targets={addonTargets} initialTarget={initialTarget} onBusy={setBusy} handleRef={addonMaker} />
          : failed ? <Banner class="note" tone="warn" role="alert">{failed}</Banner> : <p class="muted small" role="status">Opening the add-on maker…</p>
      ) : (
        <div class="stack" ref={form}>
          <Field label="Name" value={name} placeholder={kind === "widget" ? "Focus today" : "Focus timer"} error={error}
            onInput={(v) => { setName(v); setError(undefined); }} onEnter={() => void create()} />
          <Select label="Template" value={from} options={startersFor(kind as "app" | "widget").map((b) => ({ value: b.id, label: b.title }))} onChange={setTemplate} />
          <p class="muted small">{blueprint(from).tagline}. You can change everything later, and what is open now is kept.</p>
          {failed && <Banner class="note" tone="warn" role="alert">{failed}</Banner>}
        </div>
      )}
    </Sheet>
  );
}
