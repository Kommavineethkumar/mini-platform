// Settings › Models: what the host says about an assistant (crates/mini-host/src/acp_registration.rs, acp_registry.rs), in the words
// this page uses. The host writes for the people who connect programs to it ("runtime", "registration", "ACP"); a person here added an
// assistant. Pure, unit tested; a sentence it does not know keeps its meaning with only those words changed.

/** Whole sentences that need more than another word. The first that fits is used. */
const SAID: readonly [RegExp, string][] = [
  [/^No such (ACP|agent) registration\.$/, "That assistant is no longer here. It may have been removed."],
  [/^Enter an executable name or absolute path\.$/, "Enter a command, or the full path of a program."],
  [/^Enter an absolute profile directory for this runtime\.$/, "Enter the full path of the account folder."],
  [/^Could not start the (ACP executable|registered runtime)\./, "The assistant did not start. Check that it is installed on this computer."],
  [/^This registration uses a custom command\./, "This assistant is started with your own command. Sign in with that program itself."],
  [/^Sign-in requires Mini Terminal/, "Sign-in needs Terminal, which cannot run here."],
  [/did not negotiate protocol version|does not support ACP version|invalid JSON|protocol compatibility/, "The assistant did not answer in a way Mini understands. Update it, then try again."],
  [/^Could not (read|open) (runtime|ACP) (output|input)\.$/, "Mini lost touch with the assistant. Try again."],
  [/Could not reach the ACP Registry\.$/, "Mini could not reach the public list. Check your connection, then try again."],
  [/ACP Registry (returned|catalog is|rejected)|Could not read the ACP Registry/, "The public list did not answer properly. Try again later."],
];

/** `said` in this page's words. */
export function plainReason(said: string): string;
export function plainReason(said: string | undefined): string | undefined;
export function plainReason(said: string | undefined): string | undefined {
  if (!said) return said;
  const whole = SAID.find(([is]) => is.test(said));
  if (whole) return whole[1];
  return said
    .replace(/\bACP Registry\b/g, "public list")
    .replace(/\b(?:ACP |agent )?registration\b/g, "assistant")
    .replace(/\bACP (?=agent\b)/g, "")
    .replace(/\bon the runtime host\b/g, "on this computer")
    .replace(/\bruntime\b/g, "assistant");
}
