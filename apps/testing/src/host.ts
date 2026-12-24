// Everything the view asks of Mini, in one place, so a test can stand in for it.
import { mini } from "@mini/sdk";
import { isPractice, practiceShop } from "./core/practice";
import type { Cap } from "./core/store";
import type { SignIn, Wire, WireAnswer } from "./core/types";

/** A key in Vault as Tests may see it: what it is called, never what it is. */
export interface VaultKey { id: string; label: string; sub: string; kind: "login" | "api_key" }
export interface Services {
  cap: Cap;
  send: (w: Wire) => Promise<WireAnswer>;
  copy: (text: string) => Promise<void>;
  /** Hands the person a text file to save. False when this frame cannot. */
  download: (name: string, text: string) => boolean;
  vaultKeys: () => Promise<{ keys: VaultKey[]; locked: boolean }>;
  /** Puts what was typed into Vault and answers the key that stands for it. Mini asks the person first. */
  keepInVault: (s: Pick<SignIn, "as" | "user" | "secret">, site: string, label: string) => Promise<{ id: string; label: string }>;
  title: (title: string, sub?: string) => void;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function hostServices(): Services {
  const shop = practiceShop(), cap: Cap = (c, op, args) => mini.cap(c, op, args);
  return {
    cap,
    // The tea shop is inside this app: nothing leaves it. The pause is there so a press can be seen to do something.
    send: async (w) => { if (isPractice(w.url)) { await wait(140); return shop(w); } return cap<WireAnswer>("net.fetch", "request", w); },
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
    vaultKeys: async () => {
      const r = await mini.vault.listStatus();
      const keys = (r.items ?? []).flatMap((i): VaultKey[] => {
        if (i.kind !== "login" && i.kind !== "api_key") return [];
        const label = i.name || i.title || i.site || "Key without a name", provider = typeof i.provider === "string" ? i.provider : "";
        return [{ id: i.id, label, kind: i.kind, sub: [i.username, i.site ?? provider].filter((x) => x && x !== label).join(", ") }];
      });
      return { keys, locked: r.locked === true };
    },
    keepInVault: async (s, site, label) => {
      const item = await mini.vault.create(s.as === "basic" ? { kind: "login", name: label, site, username: s.user, password: s.secret } : { kind: "api_key", name: label, provider: site, key: s.secret });
      return { id: item.id, label: item.name || label };
    },
    title: (title, sub) => mini.ui.setTitle(title, sub),
  };
}

/** What the person reads when a call failed: the host's own sentence, which is written for them. */
export const explain = (e: unknown): string => { const m = (e as { message?: unknown } | null)?.message; return typeof m === "string" && m.trim() ? m : "That did not work. Try again."; };
