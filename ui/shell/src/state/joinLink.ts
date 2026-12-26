// An invite clicked outside Mini: `mini://join?portal=<address>&token=<code>` (docs/CONTRACT.md, "Links that open an invite"). The
// team's own invite page writes it. Like every link it is a stranger's text (openLink.ts), so it is read strictly and does one thing:
// it fills the link in where a person joins. Nothing is asked of that address and nobody joins until the person presses for it.
import { signal } from "@preact/signals";

const JOIN = /^mini:\/\/join\/?\?([^\s#?]*)$/i;
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
/** A join link, well made or not: it is answered here and nowhere else. */
export const looksLikeJoinLink = (text: string): boolean => /^mini:\/\/join(?:[/?]|$)/i.test(text.trim());

/** The invite as the ordinary link a person would paste, or null. Only a server's own address, over https unless it is this computer. */
export function parseJoinLink(text: string): string | null {
  const m = text.length > 2048 ? null : JOIN.exec(text.trim());
  if (!m) return null;
  const q = [...new URLSearchParams(m[1])], one = (k: string) => q.find(([n]) => n === k)?.[1] ?? "";
  if (q.length !== 2 || !TOKEN.test(one("token"))) return null;
  try {
    const u = new URL(one("portal")), here = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if ((u.protocol !== "https:" && !(u.protocol === "http:" && here)) || u.username || u.password || u.search || u.hash || u.pathname !== "/") return null;
    return `${u.origin}/invite/${one("token")}`;
  } catch { return null; }
}

/** The invite that opened Mini, until the form it is for has taken it. Held here alone: the code in it is not kept or put in a view's params. */
export const arrivedInvite = signal<string | null>(null);
export function takeInvite(): string | undefined { const v = arrivedInvite.peek(); arrivedInvite.value = null; return v ?? undefined; }
