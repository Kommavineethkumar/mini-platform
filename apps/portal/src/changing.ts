// Correcting or taking back a message one wrote (docs/design/collaboration-framework.md § Correcting a message). Pure.
import { splitItems, encodeMentions, whoText, withItems, type MessageItem, type Names, type Person } from "@mini/sdk/conversations";
import { parseAddress, type Address, type ChatMessage, type Message } from "@mini/types";
import { findReference } from "./partnerShare";
import { asRead } from "./sendTo";

/** Whether a message is this person's own, held by the portal, and still there to change. */
export const isOwn = (m: ChatMessage, me: Address): m is Message => !m.pending && !m.notice && !m.removed && m.from === me;

/** Whether its words can be corrected. One that asks a question, or carries a shared item in its words, can only be taken back. */
export const canCorrect = (m: Message): boolean => !m.subject && !findReference(m.body) && asRead(m) === m;

/** This person's last message that can be corrected, among those held. */
export const lastToCorrect = (items: readonly ChatMessage[], me: Address): Message | undefined =>
  items.reduce<Message | undefined>((last, m) => (isOwn(m, me) && canCorrect(m) ? m : last), undefined);

export interface Words { /** As it is typed: people by name. */ draft: string; picked: Person[]; items: MessageItem[] }

/** A message as it was written: `@Name` for each person it names, and what it carries apart. What would not come back the same is left as it is stored. */
export function wordsOf(m: Pick<Message, "body">, names: Names): Words {
  const { text, items } = splitItems(m.body), picked: Person[] = [];
  const draft = text.replace(/@\{([^{}\s]+)\}/g, (all, raw: string) => {
    const address = parseAddress(raw);
    if (!address) return all;
    const name = whoText(address, names);
    if (!picked.some((p) => p.address === address)) picked.push({ address, name });
    return `@${name}`;
  });
  return encodeMentions(draft, picked) === text ? { draft, picked, items } : { draft: text, picked: [], items };
}

/** What is sent for the words as they stand now; anyone in `people` typed as `@Name` is named too. */
export const bodyOf = (draft: string, was: Words, people: readonly Person[]): string =>
  withItems(encodeMentions(draft, [...was.picked, ...people.filter((p) => !was.picked.some((x) => x.address === p.address))]), was.items);
