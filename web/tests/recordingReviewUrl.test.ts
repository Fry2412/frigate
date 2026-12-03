import { afterEach, describe, expect, it, vi } from "vitest";

const { baseUrl } = vi.hoisted(() => ({
  baseUrl: "https://frigate.example.test/nvr/",
}));
vi.mock("@/api/baseUrl.ts", () => ({ baseUrl }));

import {
  createRecordingReviewUrl,
  parseRecordingReviewLink,
  RECORDING_REVIEW_LINK_PARAM,
} from "@/utils/recordingReviewUrl";

afterEach(() => vi.restoreAllMocks());

describe("History timestamp links", () => {
  it("round-trips an underscore camera name under a reverse proxy prefix", () => {
    const url = new URL(
      createRecordingReviewUrl("/review", {
        camera: "front_door",
        timestamp: 1700000000.75,
      }),
    );
    expect(url.origin).toBe("https://frigate.example.test");
    expect(url.pathname).toBe("/nvr/review");
    expect(
      parseRecordingReviewLink(
        url.searchParams.get(RECORDING_REVIEW_LINK_PARAM),
      ),
    ).toEqual({ camera: "front_door", timestamp: 1700000000 });
  });

  it.each([
    null,
    "front",
    "_123",
    "front_",
    "front_NaN",
    "front_0",
    "front_-1",
  ])("rejects malformed or invalid timestamp %s", (value) =>
    expect(parseRecordingReviewLink(value)).toBeUndefined(),
  );

  it("clamps future links to now", () => {
    vi.spyOn(Date, "now").mockReturnValue(1700000000000);
    expect(parseRecordingReviewLink("front_1800000000")).toEqual({
      camera: "front",
      timestamp: 1700000000,
    });
  });
});
