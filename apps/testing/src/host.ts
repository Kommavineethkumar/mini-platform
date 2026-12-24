// Everything the view asks of Mini, in one place, so a test can stand in for it.
import { mini } from "@mini/sdk";
import { sender } from "./core/older";
import { BROWSER, LIST, type PageAnswer, type PageCheck, pageRunner, readList } from "./core/pages";
import { isPractice, practiceShop } from "./core/practice";
import type { Heard } from "./core/pretend";
import type { Cap } from "./core/store";
import type { SignIn, Wire, WireAnswer } from "./core/types";

/** A key in Vault as Tests may see it: what it is called, never what it is. */
export interface VaultKey { id: string; label: string; sub: string; kind: "login" | "api_key" }
export interface Services {
  cap: Cap;
  send: (w: Wire) => Promise<WireAnswer>;
  /** The page checks recorded in the Browser. Null when it has none to give: not here, or its Labs switch is off. */
  pages: () => Promise<PageCheck[] | null>;
  runPage: (check: string, values: Record<string, string>, stopped?: () => boolean) => Promise<PageAnswer>;
  /** Brings another part of Mini to the front: the Browser with what a check did, Vault to unlock it, the switch in Labs. */
  show: (what: "browser" | "vault" | "labs") => void;
  /** Labs, "Pretend server": answers other programs on this computer for as long as this is read (`net.listen`). */
  listen: (args: object, signal: AbortSignal) => AsyncIterable<Heard>;
  copy: (text: string) => Promise<void>;
  /** Hands the person a text file to save. False when this frame cannot. */
  download: (name: string, text: string) => boolean;
  /** Mini asks the person each time, so the names are asked for once and held until Tests closes; `again` asks anew. */
  vaultKeys: (again?: boolean) => Promise<{ keys: VaultKey[]; locked: boolean }>;
  /** Puts what was typed into Vault and answers the key that stands for it. Mini asks the person first. */
  keepInVault: (s: Pick<SignIn, "as" | "user" | "secret">, site: string, label: string) => Promise<{ id: string; label: string }>;
  title: (title: string, sub?: string) => void;
  /** This app's switches in Settings, Labs. `heard` is told each time one is turned. */
  labs: (heard?: (on: LabsOn) => void) => LabsOn;
}
/** What is turned on in Labs: a table of values, comparing two servers, running by itself, standing in for a server. All off until the person says so. */
export interface LabsOn { rows: boolean; compare: boolean; watch: boolean; pretend: boolean }
export const labsFrom = (s: Record<string, unknown> | undefined): LabsOn => ({ rows: s?.labsRows === true, compare: s?.labsCompare === true, watch: s?.labsWatchTests === true, pretend: s?.labsPretend === true });

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function hostServices(): Services {
  let known: VaultKey[] | undefined;
  const shop = practiceShop(), cap: Cap = (c, op, args) => mini.cap(c, op, args), out = sender(cap), invoke = (action: string, input: unknown) => mini.call(action, input);
  return {
    cap,
    // The tea shop is inside this app: nothing leaves it. The pause is there so a press can be seen to do something.
    send: async (w) => { if (isPractice(w.url)) { await wait(140); return shop(w); } return out<WireAnswer>(w); },
    pages: async () => { try { return readList(await invoke(LIST, {})); } catch { return null; } },
    runPage: pageRunner(invoke, { now: () => Date.now(), wait }),
    show: (what) => mini.ui.openView(what === "labs" ? { app: "core", view: "settings", params: { section: "labs", row: "lab-pagechecks" } } : { app: what === "vault" ? "dev.mini.vault" : BROWSER, view: "main" }),
    listen: (args, signal) => mini.capStream<Heard>("net.listen", "serve", args, { signal }),
    copy: async (text) => {
      try { await navigator.clipboard.writeText(text); } catch {
        const t = document.createElement("textarea"), back = document.activeElement as HTMLElement | null;
        t.value = text;
        t.setAttribute("aria-hidden", "true");
        t.style.position = "fixed"; t.style.opacity = "0";
        document.body.append(t);
        t.select();
        const ok = document.execCommand("copy");
        t.remove();
        back?.focus();
        if (!ok) throw new Error("Copying is not possible here.");
      }
    },
    download: (name, text) => {
      try {
        const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" })), a = document.createElement("a");
        a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
      } catch { return false; }
    },
    vaultKeys: async (again) => {
      if (known && !again) return { keys: known, locked: false };
      const r = await mini.vault.listStatus();
      const keys = (r.items ?? []).flatMap((i): VaultKey[] => {
        if (i.kind !== "login" && i.kind !== "api_key") return [];
        const label = i.name || i.title || i.site || "Key without a name", provider = typeof i.provider === "string" ? i.provider : "";
        return [{ id: i.id, label, kind: i.kind, sub: [i.username, i.site ?? provider].filter((x) => x && x !== label).join(", ") }];
      });
      if (!r.locked) known = keys;
      return { keys, locked: r.locked === true };
    },
    keepInVault: async (s, site, label) => {
      const item = await mini.vault.create(s.as === "basic" ? { kind: "login", name: label, site, username: s.user, password: s.secret } : { kind: "api_key", name: label, provider: site, key: s.secret });
      known?.push({ id: item.id, label: item.name || label, sub: site, kind: s.as === "basic" ? "login" : "api_key" });
      return { id: item.id, label: item.name || label };
    },
    title: (title, sub) => mini.ui.setTitle(title, sub),
    labs: (heard) => { if (heard) mini.on("settings", (s) => heard(labsFrom(s as Record<string, unknown>))); return labsFrom(mini.settings); },
  };
}

/** What the person reads when a call failed: the host's own sentence, which is written for them. */
export const explain = (e: unknown): string => { const m = (e as { message?: unknown } | null)?.message; return typeof m === "string" && m.trim() ? m : "That did not work. Try again."; };
