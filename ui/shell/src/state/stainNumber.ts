export * from "@mini/sdk/stain-number";

/**
 * Characters that turn the direction of the text around them can make a line read as something else than what it says: a file's
 * ending, an address or a command shows in another order than it has. Each shows as a mark where somebody decides by the words, the
 * same one the host puts on the words an action would send (crates/mini-host/src/card.rs `words_up_to`). Only for what is shown.
 */
export const turnsShown = (text: string): string => text.replace(/[\u202a-\u202e\u2066-\u2069]/g, "\ufffd");
