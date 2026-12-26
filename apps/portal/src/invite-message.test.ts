import { expect, it } from "vitest";
import { inviteMessage } from "./sections/Members";
import { parseInvite } from "../../../ui/shell/src/pages/settings/accountsLogic";

const until = new Date(2026, 11, 31, 12).getTime(), token = "uFfR0iiafluubZjR_3Y_P6t5qYJfUPpoQtbKt-vfDC4";

it("says what the link is, where it goes and until when, and Mini reads the whole message", () => {
  const url = `https://portal.acme.test/invite/${token}`;
  const words = inviteMessage({ org: "Acme", url, token, portal: "https://portal.acme.test", until });
  expect(words).toContain(`Join Acme in Mini: ${url}\n`);
  expect(words).toMatch(/only for you and works until .*31/);
  // The code is in the link already.
  expect(words.split(token)).toHaveLength(2);
  expect(parseInvite(words)).toEqual({ portalUrl: "https://portal.acme.test", token });
});

it("gives the code and the address where the portal makes no link", () => {
  const words = inviteMessage({ org: "Acme & Sons", token, portal: "http://127.0.0.1:36087" });
  expect(words).toContain("Portal address: http://127.0.0.1:36087\nInvite code: ");
  expect(words).toMatch(/The code is only for you\.$/);
  // Pasted into one line, too.
  for (const pasted of [words, words.replace(/\s+/g, " ")]) expect(parseInvite(pasted)).toEqual({ portalUrl: "http://127.0.0.1:36087", token });
  expect(inviteMessage({ org: "Acme", token })).not.toContain("address:");
});
