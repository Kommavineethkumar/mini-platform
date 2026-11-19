// Someone else's words, made safe to place inside a prompt's quote (docs/design/company-and-federation.md § 2): folded to what a
// reader sees (fullwidth `＜` is `<`), invisible format characters dropped, then every angle bracket encoded, so the text can
// neither open nor close a tag. The Agent's work gate quotes mail and tasks with it; Team board quotes a shared task with it.

export const defangUntrusted = (s: string): string =>
  s.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/</g, "&lt;").replace(/>/g, "&gt;");
