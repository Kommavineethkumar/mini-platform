// A message that an app sent for somebody ends in a line of its own with a link to what it is about: "@Ben Please look at a card" from
// Creative, a comment from Notes. In a list that link is a button with the app's name, not text.
import { parseItemLink, type ItemLink } from "@mini/types/itemLink";

/** The words without the last line, and where that line leads; null for a message that does not end in a link alone. */
export function linkAtEnd(body: string): { text: string; link: ItemLink } | null {
  const lines = body.trimEnd().split("\n"), link = lines.length > 1 ? parseItemLink(lines.pop()?.trim() ?? "") : null, text = lines.join("\n").trimEnd();
  return link && text ? { text, link } : null;
}
