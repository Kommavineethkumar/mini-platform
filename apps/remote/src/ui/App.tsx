// Remote's root: picks the transport (inside Mini, or a phone opened from a pairing link), then the layout
// (Touch Bar strip, Control Deck, or the phone remote) from the slot and the room it has.
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini as sdkMini, type Mini } from "@mini/sdk";
import { createLinkSource, createMiniSource, defaultLinkEnv, isLinkPage, resolveBootstrap, type LinkEnv, type LinkOptions, type LinkSource, type MiniApi, type MiniSourceOptions, type RemoteSource } from "../client";
import { layoutFor, resolveTarget } from "../model";
import type { RemoteSnapshot } from "../protocol";
import { ActionSheet } from "./ActionSheet";
import { Deck } from "./Deck";
import { Mobile } from "./Mobile";
import { PairEntry } from "./PairEntry";
import { PairingModal } from "./PairingModal";
import { linkStore, miniStore, useRemote, type PrefStore } from "./state";
import { TouchBar } from "./TouchBar";

export type MiniHost = MiniApi & Pick<Mini, "handle" | "kv" | "status" | "ready">;

function useViewport() {
  const read = () => ({ w: globalThis.innerWidth || 1024, h: globalThis.innerHeight || 768 });
  const [v, setV] = useState(read);
  useEffect(() => {
    const on = () => setV(read());
    globalThis.addEventListener?.("resize", on);
    return () => globalThis.removeEventListener?.("resize", on);
  }, []);
  return v;
}

const STRIP_KEY = "mini.remote.stripMode";
const readStrip = () => { try { return globalThis.localStorage?.getItem(STRIP_KEY) === "1"; } catch { return false; } };

export interface RemoteAppProps {
  source: RemoteSource;
  store: PrefStore;
  mini?: MiniHost;
  slot?: string | null;
  settings?: Record<string, unknown> | null;
}

export function RemoteApp({ source, store, mini, slot, settings }: RemoteAppProps) {
  const ctl = useRemote({ source, store, slot: slot ?? null, settings: settings ?? null });
  const { w, h } = useViewport();
  const [stripPref, setStripPrefState] = useState(readStrip);
  const [pairOpen, setPairOpen] = useState(false);
  const link = source.via !== "mini";
  const layout = layoutFor({ slot: ctl.slot, width: w, height: h, stripPref, link });

  const setStripPref = (on: boolean) => { setStripPrefState(on); try { globalThis.localStorage?.setItem(STRIP_KEY, on ? "1" : "0"); } catch { /* blocked */ } };

  // `remote.focus.v1`: answered by this view (handler "ui").
  const snapRef = useRef<RemoteSnapshot>(ctl.snapshot);
  snapRef.current = ctl.snapshot;
  const applyRef = useRef(ctl.applyFocus);
  applyRef.current = ctl.applyFocus;
  useEffect(() => {
    if (!mini) return;
    return mini.handle("remote.focus.v1", (input: unknown) => {
      const p = applyRef.current(input);
      return {
        focusedAppId: resolveTarget(snapRef.current, p).app?.id ?? null,
        followActive: p.followActive,
        ...(p.followSource === "relay" ? { followSource: "relay" as const } : {}),
      };
    });
  }, [mini]);

  // A standing indicator in the top bar while phones are paired.
  const devices = ctl.pairing?.devices.length ?? 0;
  useEffect(() => {
    if (!mini?.status) return;
    try {
      const p = devices > 0
        ? mini.status.set({ icon: "qr", text: String(devices), tooltip: `${devices} phone${devices === 1 ? "" : "s"} paired with Remote`, tint: "ok" })
        : mini.status.clear();
      void Promise.resolve(p).catch(() => {});
    } catch { /* older host */ }
  }, [mini, devices]);

  if (link && ctl.conn === "unpaired") return <PairEntry source={source as LinkSource} error={ctl.connError} />;

  const inMini = !!mini && !link;
  const openWindow = () => mini?.ui.openView({ view: "main", slot: "window" });
  const onPair = inMini && source.pairing ? () => setPairOpen(true) : undefined;
  let onExpand: (() => void) | undefined, expandLabel: string | undefined, onDetach: (() => void) | undefined;
  if (inMini && layout === "strip") {
    if (stripPref && ctl.slot !== "dock") { onExpand = () => setStripPref(false); expandLabel = "Show control deck"; }
    else { onExpand = openWindow; expandLabel = "Open control deck"; }
  } else if (inMini && layout === "deck") {
    onExpand = () => setStripPref(true); expandLabel = "Strip mode";
    if (ctl.slot !== "window") onDetach = openWindow;
  }

  const sheetModal = ctl.sheet && layout !== "strip" ? (
    <div class={`modal-wrap${layout === "mobile" ? " bottom" : ""}`}>
      <div class="scrim" aria-hidden="true" onClick={() => ctl.setSheet(null)} />
      <div class="modal sheet-modal" role="dialog" aria-modal="true" aria-label={ctl.sheet.title}>
        <ActionSheet key={ctl.sheet.key} ctl={ctl} req={ctl.sheet} />
      </div>
    </div>
  ) : null;

  return (
    <div class={`remote layout-${layout} via-${source.via}${ctl.loaded ? "" : " loading"}`} data-layout={layout}>
      {layout === "mobile" ? <Mobile ctl={ctl} onPair={onPair} /> : (
        <>
          <TouchBar ctl={ctl} layout={layout} onPair={onPair} onExpand={onExpand} expandLabel={expandLabel} onDetach={onDetach} />
          {layout === "deck" && <Deck ctl={ctl} />}
        </>
      )}
      {!ctl.loaded && ctl.conn !== "unpaired" && <div class="loading-line" role="status">{ctl.conn === "offline" ? ctl.connError ?? "Remote could not reach Mini." : "Connecting…"}</div>}
      {ctl.loaded && ctl.conn !== "live" && ctl.connError && <p class="loading-line" role="status">{ctl.connError}</p>}
      {sheetModal}
      {pairOpen && <PairingModal ctl={ctl} onClose={() => setPairOpen(false)} />}
      <div class={`notice${ctl.notice ? ` show ${ctl.notice.kind}` : ""}`} role="status" aria-live="polite">{ctl.notice?.text}</div>
    </div>
  );
}

/** Follow the system theme on a phone (inside Mini the shell sets the `dark` class). */
function followSystemTheme() {
  const mq = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
  if (!mq) return;
  const apply = () => document.documentElement.classList.toggle("dark", mq.matches);
  apply();
  mq.addEventListener?.("change", apply);
}

export interface MountDeps { mini?: MiniHost; linkEnv?: LinkEnv; linkOptions?: LinkOptions; miniOptions?: MiniSourceOptions }

/** Start Remote in `el`: a phone pairing link if this page is one, otherwise inside Mini. */
export async function mount(el: HTMLElement, deps: MountDeps = {}): Promise<RemoteSource> {
  const env = deps.linkEnv ?? defaultLinkEnv();
  if (isLinkPage(env)) {
    const boot = await resolveBootstrap(env);
    if (boot) {
      followSystemTheme();
      const source = createLinkSource(boot, env, deps.linkOptions);
      render(<RemoteApp source={source} store={linkStore(boot.sessionId)} />, el);
      return source;
    }
  }
  const m = deps.mini ?? (sdkMini as unknown as MiniHost);
  await m.ready();
  const source = createMiniSource(m, deps.miniOptions);
  render(<RemoteApp source={source} store={miniStore(m)} mini={m} slot={m.view.slot} settings={m.settings} />, el);
  return source;
}
