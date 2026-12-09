import { describe, expect, it, vi } from "vitest";
import { answerShareSupport, newAnswerShareAttempt, postReviewedAnswer, readAnswerShareReceipt } from "../src/core/answer-share";
import { sha256Hex } from "../src/core/store";

const scope = { account: "account-a", org: "org-a", workspace: "workspace-a", project: "project-a" };
const target = { ...scope, projectName: "Brief review", author: "member-a" };
const who = { user: { id: target.author }, orgs: [{ id: scope.org, workspaces: [{ id: scope.workspace,
  projects: [{ id: scope.project, name: target.projectName }] }] }] };

describe("reviewed Agent answer", () => {
  it("distinguishes an older Portal, unavailable check, and exact eligible project", async () => {
    const request = vi.fn().mockResolvedValueOnce(who).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ...who, projectAnswerSharing: 1 });
    const api = { request };
    await expect(answerShareSupport(api, scope)).resolves.toEqual({ state: "unsupported" });
    await expect(answerShareSupport(api, scope)).resolves.toEqual({ state: "unconfirmed" });
    await expect(answerShareSupport(api, { ...scope, project: "same-name-other-project" })).resolves.toEqual({ state: "out-of-scope" });
    await expect(answerShareSupport(api, scope)).resolves.toEqual({ state: "supported", target });
    expect(request.mock.calls).toEqual(Array.from({ length: 4 }, () => [scope.account, "GET", "/me"]));
  });

  it("posts just the prepared answer once, then checks the same receipt using only GET", async () => {
    const content = "The exact approved answer.";
    const attempt = newAnswerShareAttempt(target, content);
    expect(attempt.key).toMatch(/^\d{13}\.[0-9a-f]{32}$/);
    expect(JSON.stringify(attempt)).not.toContain(content);
    const path = `/projects/${scope.project}/answer-shares/${attempt.key}`;
    const receipt = { state: "shared", snapshotId: "snap_" + sha256Hex(`agent-answer-v1\0${target.author}\0${attempt.key}`),
      projectId: scope.project, contentSha256: attempt.contentSha256 };
    const request = vi.fn().mockRejectedValueOnce(new Error("Reply lost"))
      .mockResolvedValueOnce({ ...receipt, contentSha256: "wrong digest" })
      .mockResolvedValueOnce({ ...receipt, snapshotId: "snap_other" })
      .mockResolvedValueOnce({ ...receipt, projectId: "other-project" })
      .mockResolvedValueOnce(receipt);
    const api = { request };
    await expect(postReviewedAnswer(api, attempt, "Answer", "Different")).rejects.toThrow("changed");
    expect(request).not.toHaveBeenCalled();
    await expect(postReviewedAnswer(api, attempt, "Answer", content)).rejects.toThrow("Reply lost");
    await expect(readAnswerShareReceipt(api, attempt)).resolves.toBeUndefined();
    await expect(readAnswerShareReceipt(api, attempt)).resolves.toBeUndefined();
    await expect(readAnswerShareReceipt(api, attempt)).resolves.toBeUndefined();
    await expect(readAnswerShareReceipt(api, attempt)).resolves.toEqual(receipt);
    expect(request.mock.calls).toEqual([[scope.account, "POST", path, { title: "Answer", content }],
      ...Array.from({ length: 4 }, () => [scope.account, "GET", path])]);
  });
});
