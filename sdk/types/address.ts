// Addresses of people and bots, on this portal or another (docs/design/company-and-federation.md § Foundation). The mirror of
// `Address` in crates/mini-portal/src/model.rs; both are checked against sdk/js/contract/address.cases.json. Pure functions, no imports.
//
//   user:<userId>                     a person on this portal
//   bot:<ownerUserId>/<botId>         a bot on this portal, acting for its owner
//   user:<userId>@<host>              a person on another portal
//   bot:<ownerUserId>/<botId>@<host>  a bot on another portal
//
// Parse once where an address comes in (`parseAddress`); code that holds an `Address` can trust its form.

export type UserAddress = `user:${string}`;
/** A bot acts for the person who owns it: `bot:<ownerUserId>/<botId>`. */
export type BotAddress = `bot:${string}/${string}`;
export type Address = UserAddress | BotAddress;

/** An address taken apart. `host` is null on this portal. */
export type AddressParts =
  | { kind: "user"; id: string; host: string | null }
  | { kind: "bot"; owner: string; bot: string; host: string | null };

const ID = /^[A-Za-z0-9_.-]{1,128}$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A lowercase DNS name with an optional port, in its one canonical spelling. */
export function isHost(s: string): boolean {
  const colon = s.indexOf(":");
  const name = colon < 0 ? s : s.slice(0, colon);
  const port = colon < 0 ? null : s.slice(colon + 1);
  if (name.length < 1 || name.length > 253 || !name.split(".").every((l) => LABEL.test(l))) return false;
  return port === null || (/^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535);
}

/** The one parser of the wire form; `null` for anything else. */
export function addressParts(s: unknown): AddressParts | null {
  if (typeof s !== "string") return null;
  const at = s.indexOf("@");
  const local = at < 0 ? s : s.slice(0, at);
  const host = at < 0 ? null : s.slice(at + 1);
  if (host !== null && !isHost(host)) return null;
  if (local.startsWith("user:")) {
    const id = local.slice(5);
    return ID.test(id) ? { kind: "user", id, host } : null;
  }
  if (!local.startsWith("bot:")) return null;
  const rest = local.slice(4), slash = rest.indexOf("/");
  if (slash < 0) return null;
  const owner = rest.slice(0, slash), bot = rest.slice(slash + 1);
  return ID.test(owner) && ID.test(bot) ? { kind: "bot", owner, bot, host } : null;
}

export function parseAddress(s: unknown): Address | null {
  return addressParts(s) ? (s as Address) : null;
}

/** The wire form of parts; `null` when they do not make an address. */
export function formatAddress(p: AddressParts): Address | null {
  // Each part is checked on its own: an id with an `@` must not turn into a host.
  if (p.host !== null && !isHost(p.host)) return null;
  if (p.kind === "user" ? !ID.test(p.id) : !ID.test(p.owner) || !ID.test(p.bot)) return null;
  const local = p.kind === "user" ? `user:${p.id}` : `bot:${p.owner}/${p.bot}`;
  return (p.host === null ? local : `${local}@${p.host}`) as Address;
}

/** A person on this portal, or `null` for an id that cannot be one. */
export function userAddress(id: string): UserAddress | null {
  return formatAddress({ kind: "user", id, host: null }) as UserAddress | null;
}

/** A bot on this portal, or `null` for ids that cannot be one. */
export function botAddress(owner: string, bot: string): BotAddress | null {
  return formatAddress({ kind: "bot", owner, bot, host: null }) as BotAddress | null;
}

const partsOf = (a: Address): AddressParts => {
  const p = addressParts(a);
  if (!p) throw new TypeError(`not an address: ${String(a)}`);
  return p;
};

/**
 * Who answers for an address: the user, or the bot's owner. On another portal that is `<userId>@<host>`, which is never a
 * local user id, so comparing it with a local user can only fail: `bot:<me>/x@other` is never one of my bots.
 */
export function addressOwner(a: Address): string {
  const p = partsOf(a);
  const id = p.kind === "user" ? p.id : p.owner;
  return p.host === null ? id : `${id}@${p.host}`;
}

/** The other portal an address lives on; `null` on this portal. */
export function addressHost(a: Address): string | null {
  return partsOf(a).host;
}

export function isLocalAddress(a: Address): boolean {
  return addressHost(a) === null;
}

export function isBotAddress(a: Address): a is BotAddress {
  return partsOf(a).kind === "bot";
}
