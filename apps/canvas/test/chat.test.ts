// The chat's mention helpers and where the room's channel lives.
import { describe, expect, it } from "vitest";
import { channelScope, encodeMentions, mentionQuery, segments, suggest, wantsChat, type Person } from "../src/chat";

const asha: Person = { address: "user:usr_asha", name: "Asha Rao" };
const ash: Person = { address: "user:usr_ash", name: "Ash" };

describe("canvas chat helpers", () => {
  it("finds the @word being typed, but not inside an email or after a space", () => {
    expect(mentionQuery("hi @as", 6)).toEqual({ start: 3, query: "as" });
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("mail asha@acme.test", 19)).toBeNull();
    expect(mentionQuery("hi @asha there", 14)).toBeNull();
    expect(mentionQuery("hi @as there", 6)).toEqual({ start: 3, query: "as" });
  });

  it("suggests people by any word of their name", () => {
    expect(suggest([asha, ash], "ra").map((p) => p.name)).toEqual(["Asha Rao"]);
    expect(suggest([asha, ash], "as").map((p) => p.name)).toEqual(["Ash", "Asha Rao"]);
    expect(suggest([asha, ash], "zz")).toEqual([]);
  });

  it("sends picked names as addresses, the longest name first, and leaves look-alikes alone", () => {
    expect(encodeMentions("@Asha Rao and @Ash, see @Ashley", [ash, asha])).toBe("@{user:usr_asha} and @{user:usr_ash}, see @Ashley");
    expect(encodeMentions("mail me@Ash.", [ash])).toBe("mail me@Ash.");
  });

  it("does not silently redirect selected mentions between teammates with the same display name", () => {
    const other: Person = { address: "user:usr_other_asha", name: "Asha Rao" };
    const short: Person = { address: "user:usr_short", name: "Asha" };
    expect(encodeMentions("@Asha Rao and @Asha Rao, cc @Asha.", [asha, other, short]))
      .toBe("@Asha Rao and @Asha Rao, cc @{user:usr_short}.");
    expect(encodeMentions("@Asha Rao, thanks", [other])).toBe("@{user:usr_other_asha}, thanks");
  });

  it("reads explicit mentions back out of a body", () => {
    expect(segments("@{user:usr_1} ping @{bot:usr_1/triage}!")).toEqual([{ mention: "user:usr_1" }, { text: " ping " }, { mention: "bot:usr_1/triage" }, { text: "!" }]);
    expect(segments("no @{mention here")).toEqual([{ text: "no @{mention here" }]);
  });

  it("puts the channel in the room's own workspace or project, by the portal's id", () => {
    expect(channelScope({ kind: "workspace", workspaceId: "acc_1/ws_1" })).toEqual({ kind: "workspace", id: "ws_1" });
    expect(channelScope({ kind: "project", workspaceId: "acc_1/ws_1", projectId: "org_1:prj_2" })).toEqual({ kind: "project", id: "prj_2" });
    expect(channelScope({ kind: "personal", workspaceId: "local:ws_1" })).toBeNull();
  });
});

describe("wantsChat", () => {
  it("opens the chat only for an inbox hand-off that asks for it", () => {
    expect(wantsChat({ chat: true, conversation: "cv_1" })).toBe(true);
    expect(wantsChat({ chat: "yes" })).toBe(false);
    expect(wantsChat({})).toBe(false);
    expect(wantsChat(undefined)).toBe(false);
    expect(wantsChat(null)).toBe(false);
  });
});
