// A link in an answer, with the site's small icon before it when Mini already knows it (from the Browser's own cache; never
// fetched). An unknown site looks exactly as a link always did: no empty box, no letter tile, no spinner.
import { Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { displayAddress, useAnswerIcon } from "./answerIcons";

/** The tooltip: the address, and above it the title when there is one that says something more. */
const tipOf = (href: string, title?: string) => (title && title !== href ? `${title}\n${href}` : href);

/** The site's icon as a decorative picture (empty alt), so a screen reader reads the same words as without it. */
function SiteIcon({ icon }: { icon: string }) {
  return <img class="answer-link-icon" src={icon} alt="" width={14} height={14} loading="lazy" decoding="async" />;
}

/**
 * `href` is passed through unchanged: the caller has already decided it is safe to link. A bare address (the text is the address
 * itself) is shown as its site and the start of its path; the full address stays in the tooltip and in `href`.
 */
export function AnswerLink({ href, children, title }: { href: string; children: ComponentChildren; title?: string }) {
  const icon = useAnswerIcon(href);
  const bare = typeof children === "string" && children === href;
  return (
    <a class="answer-link" href={href} target="_blank" rel="noopener noreferrer" title={tipOf(href, title)}>
      {icon && <SiteIcon icon={icon} />}
      {bare ? displayAddress(href) : children}
    </a>
  );
}

/** The mark on a source chip: the site's icon when known, the plain globe when not. */
export function SourceIcon({ url }: { url: string }) {
  const icon = useAnswerIcon(url);
  return icon ? <SiteIcon icon={icon} /> : <Icon name="globe" size={12} />;
}
