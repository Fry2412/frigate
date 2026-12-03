import { describe, expect, it } from "vitest";
import { resolveMulticamPlaybackQuality } from "@/utils/recordingQuality";

describe("shared MultiCam playback quality", () => {
  it("requests the original recording on every camera", () => {
    expect(
      [true, false, undefined].map((subEnabled) =>
        resolveMulticamPlaybackQuality("main", subEnabled),
      ),
    ).toEqual(["main", "main", "main"]);
  });

  it("keeps a camera without a configured sub stream on its original stream", () => {
    expect(resolveMulticamPlaybackQuality("sub", true)).toBe("sub");
    expect(resolveMulticamPlaybackQuality("sub", false)).toBe("main");
  });

  it("keeps Auto adaptive and uses Auto when no preference has loaded", () => {
    expect(resolveMulticamPlaybackQuality("auto", false)).toBe("auto");
    expect(resolveMulticamPlaybackQuality(undefined, true)).toBe("auto");
  });
});
