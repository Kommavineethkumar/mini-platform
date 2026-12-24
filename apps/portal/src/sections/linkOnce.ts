// What a link to the Portal asks for beyond a page (a milestone, a form that opens), followed once for each time it is pressed:
// closing what it opened and opening it again by hand starts plain.
import { useEffect, useState } from "preact/hooks";
import { useSession } from "../session";

const followed = new WeakSet<object>();

/** The params of the link that led here when they ask for something of this part of the page, and it was not followed yet. */
export function useLinkOnce(asks: (params: Readonly<Record<string, string>>) => boolean): Readonly<Record<string, string>> | undefined {
  const params = useSession().nav?.params;
  const take = () => (params && !followed.has(params) && asks(params) ? params : undefined);
  const [link, setLink] = useState(take);
  // Again for a link that comes while this part is already on screen.
  useEffect(() => {
    const next = take();
    if (next) { followed.add(next); setLink(next); }
  }, [params]);
  return link;
}
