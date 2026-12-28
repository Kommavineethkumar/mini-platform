import { ToastStack } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { installedCopy, named, type Naming } from "../core/naming";
import { givenVersion, sentEntry, withSent } from "../core/published";
import type { Draft } from "../core/types";
import { NameIcon } from "./NameIcon";
import { forLocalInstall, type InstalledApp, randomHex } from "./PublishMenu";

// Changing an app's name and icon (docs/design/builder-app-icons.md): the dialog, keeping what was chosen, and sending the app to
// Mini again when Mini has it. Mini asks about it as about any install, with what the person allowed before already set.

export interface NamingHost {
  /** The open app, read when it is needed: it may change while the dialog is open. */
  current: () => Draft | null;
  /** An app that is not open. Rejects when it is gone. */
  load: (projectId: string) => Promise<Draft>;
  /** The project of the app Mini knows by this id, or null when Builder does not keep it. */
  projectOf: (appId: string) => Promise<string | null>;
  /** Keep the app under its new name and icon, whether it is the open one or not. */
  keep: (d: Draft) => Promise<void>;
  /** Keep what was sent to Mini: its id, version and `sent`. */
  keepSent: (d: Draft) => Promise<void>;
  installed?: () => Promise<InstalledApp[]>;
  install?: (name: string, base64: string, how?: { appId?: string; naming?: true }) => void;
  /** Shares this app as its Share button does, or nothing when that button is not on screen. */
  share?: (d: Draft) => (() => void) | undefined;
}

type Open = { draft: Draft; inMini: boolean; /** On the way to sharing it: a new name is followed by the offer to share. */ thenShare?: boolean };
type Note = { text: string; sub?: string; warn?: true; share?: () => void };

export interface NamingControl {
  /** Opens the dialog for one of Builder's apps, or for the open one. */
  open: (projectId?: string) => Promise<void>;
  /** Opens it for an installed app, by the id Mini knows it by. False when Builder does not have that app. */
  openInstalled: (appId: string, thenShare?: boolean) => Promise<boolean>;
  /** The dialog and its notice, to draw on any screen. */
  view: ComponentChildren;
}

export function useNaming(host: NamingHost, busy: boolean): NamingControl {
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  const have = async (d: Draft): Promise<InstalledApp | undefined> => {
    try { return (await host.installed?.())?.find((r) => r.id === d.id); } catch { return undefined; }
  };
  const read = async (projectId?: string): Promise<Draft | null> => {
    const now = host.current();
    if (!projectId || now?.projectId === projectId) return now;
    try { return await host.load(projectId); } catch { return null; }
  };
  const show = async (draft: Draft | null, thenShare?: boolean) => {
    if (!draft) { setNote({ text: "The app could not be opened.", warn: true }); return; }
    setNote(null);
    setOpen({ draft, inMini: false, ...(thenShare ? { thenShare } : {}) });
    // Mini's list takes a moment; the dialog does not wait for it.
    if (await have(draft)) setOpen((o) => (o?.draft === draft ? { ...o, inMini: true } : o));
  };

  // A turn that is running ends in a version of its own, so a new name waits for it and is then a step after it.
  const running = (d: Draft) => busy && Boolean(d.app) && d.projectId === host.current()?.projectId;
  const waiting = useRef<{ was: Draft; to: Naming; thenShare?: boolean } | null>(null);
  useEffect(() => {
    const w = waiting.current;
    if (busy || !w) return;
    waiting.current = null;
    void save(w.was, w.to, w.thenShare);
  }, [busy]);

  const save = async (was: Draft, to: Naming, thenShare?: boolean) => {
    setOpen(null);
    if (running(was)) { waiting.current = { was, to, thenShare }; return; }
    try {
      // The app as it is now, not as it was when the dialog opened: another change may have been kept since.
      const before = (await read(was.projectId)) ?? was;
      const after = await named(before, to);
      if (after === before) return;
      await host.keep(after);
      // Other people have it too: they see the new name once it is shared again, and nobody but its maker can do that.
      const had = Boolean(givenVersion(after)), given = had || Boolean(thenShare);
      const team = () => { const share = host.share?.(after); setNote(!had ? { text: `It is called ${after.name} now.`, sub: "Nobody has it yet.", ...(share ? { share } : {}) } : { text: `Your team still sees the old ${after.name === before.name ? "icon" : "name"}.`, sub: "Share it again to change theirs.", ...(share ? { share } : {}) }); };
      const there = host.install && await have(before);
      if (!there) { if (given) team(); return; }
      const copy = installedCopy(before, after, there.version);
      if (!copy) {
        if (given) team();
        else setNote({ text: "Your Mini still has the old name and icon.", sub: "Publish the app to change them there too." });
        return;
      }
      const next = forLocalInstall(copy.draft, randomHex());
      const pkg = await import("../core/package");
      const base64 = pkg.base64(pkg.installPackage(next));
      await host.keepSent({ ...next, sent: withSent(before.sent, await sentEntry(next, copy.turn)) });
      host.install?.(next.name, base64, { appId: next.id, naming: true });
      if (given) team();
    } catch (e) {
      setNote({ text: "The name and icon could not be changed.", sub: e instanceof Error ? e.message : String(e), warn: true });
    }
  };

  return {
    open: async (projectId) => show(await read(projectId)),
    openInstalled: async (appId, thenShare) => {
      const now = host.current();
      if (now?.id === appId && now.projectId) { await show(now, thenShare); return true; }
      const id = await host.projectOf(appId).catch(() => null);
      const d = id ? await host.load(id).catch(() => null) : null;
      if (d) { await show(d, thenShare); return true; }
      return false;
    },
    view: (
      <>
        {open && (
          <NameIcon draft={open.draft} name={open.draft.name.trim() || open.draft.app?.header.name || ""} inMini={open.inMini}
            busy={running(open.draft)}
            onSave={(to) => { void save(open.draft, to, open.thenShare); }} onClose={() => setOpen(null)} />
        )}
        {note && (
          <ToastStack label="Name and icon" center items={[{ id: "naming", text: note.text, ...(note.sub ? { sub: note.sub } : {}), ...(note.warn ? { kind: "warn" as const, icon: "warn" } : {}),
            ...(note.share ? { actions: [{ label: "Share it now", run: () => { setNote(null); note.share?.(); } }] } : {}), duration: note.share ? 20000 : 8000 }]}
            onDismiss={() => setNote(null)} pauseOnHover />
        )}
      </>
    ),
  };
}
