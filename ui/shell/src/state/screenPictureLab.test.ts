import { afterEach, describe, expect, it, vi } from "vitest";
import { labsKnown, labWinPicture } from "./labSignals";
import { startScreenPictureLab } from "./screenPictureLab";

let stop = () => {};
afterEach(() => { stop(); stop = () => {}; labsKnown.value = false; labWinPicture.value = false; });

describe("the switch for screen pictures on Windows", () => {
  it("says how it stands once it is known, and each time it moves", () => {
    const send = vi.fn();
    stop = startScreenPictureLab(send, true);
    expect(send).not.toHaveBeenCalled();
    labsKnown.value = true;
    expect(send.mock.calls).toEqual([[{ type: "menubar.picture.lab", on: false }]]);
    labWinPicture.value = true;
    expect(send).toHaveBeenLastCalledWith({ type: "menubar.picture.lab", on: true });
    labWinPicture.value = false;
    expect(send).toHaveBeenLastCalledWith({ type: "menubar.picture.lab", on: false });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("is quiet on a Mac and on Linux", () => {
    const send = vi.fn();
    stop = startScreenPictureLab(send, false);
    labsKnown.value = true;
    labWinPicture.value = true;
    expect(send).not.toHaveBeenCalled();
  });
});
