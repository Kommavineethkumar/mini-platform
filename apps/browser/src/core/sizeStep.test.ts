import { describe, expect, it } from "vitest";
import { fileSize } from "./downloadDays";
import { statusLine, type Download } from "./downloads";
import { cardLine } from "./landing";
import { sizeStep } from "./sizeStep";

const d = (o: Partial<Download>): Download => ({ id: "d1", url: "https://files.example/a.zip", name: "a.zip", state: "started", startedAt: 0, ...o });

describe("download sizes", () => {
  it("count in 1,024 on Windows, as File Explorer does, and in 1,000 elsewhere", () => {
    expect(sizeStep("windows")).toBe(1024);
    for (const p of ["mac", "linux", "other"] as const) expect(sizeStep(p)).toBe(1000);
    expect(fileSize(5_242_880, 1024)).toBe("5.0 MB");
    expect(fileSize(5_242_880, 1000)).toBe("5.2 MB");
    expect(statusLine(d({ receivedBytes: 1_048_576, totalBytes: 5_242_880 }), 0, 1024)).toBe("1.0 MB / 5.0 MB");
    expect(statusLine(d({ receivedBytes: 1_048_576, totalBytes: 5_242_880 }), 0, 1000)).toBe("1.0 MB / 5.2 MB");
    expect(cardLine(d({ state: "completed", totalBytes: 5_242_880 }), 1024)).toBe("5.0 MB · from files.example");
  });
});
