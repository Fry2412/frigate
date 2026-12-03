import type { PlaybackQuality } from "@/types/record";

export function resolveMulticamPlaybackQuality(
  requested: PlaybackQuality | undefined,
  subEnabled: boolean | undefined,
): PlaybackQuality {
  // A low-quality pin cannot be used on cameras that don't record a sub
  // stream. Keep those tiles playing original footage instead of going blank.
  if (requested === "sub" && subEnabled === false) {
    return "main";
  }

  return requested ?? "auto";
}
