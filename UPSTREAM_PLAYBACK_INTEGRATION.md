# Upstream playback integration

This branch builds on fork `main` (`9e7adb2a`). The upstream comparison was
pinned to `582ec9b9` on `dev`. A full merge had 120 conflicting files,
including authentication, recording/export internals and database migrations.
This is a targeted integration, not a full Dev upgrade.

| Upstream change | Fork adaptation |
| --- | --- |
| [#22537](https://github.com/blakeblackshear/frigate/pull/22537) | Timestamp links for History, with the fork's camera permissions, reverse proxy base path, mobile quality drawer and synchronized player controls preserved. The link opens one camera at a timestamp, not the sender's grid layout. |
| [#24162](https://github.com/blakeblackshear/frigate/pull/24162) | Clear a stuck loading indicator when a timeline selection is cancelled. |
| [#24488](https://github.com/blakeblackshear/frigate/pull/24488) | Restore the last selected History sidebar tab. |
| [#25067](https://github.com/blakeblackshear/frigate/pull/25067) | Match cached preview frames to the exact camera on the fork's listing, preview creation and export paths, including recovery. |

MultiCam still plays a separate recording per camera on a shared timeline.
The existing quality menu now applies to the whole grid: **Original** requests
the main recording on every camera, **Auto** lets each player adapt, and the low
quality option keeps cameras without a configured sub stream on their main
recording. Original needs main-stream footage at that time and a supported
browser codec. It is not a fallback to previews when that recording is missing.

Authentication, database migrations, camera configuration and CI/CD workflows
are not replaced. Before deploying, test on a non-production instance with two
cameras, change from Auto to Original during playback, check that both players
remain in sync after a seek or quality change, and test an account without
access to one of the cameras.

## Validation

- TypeScript check and Vite production bundling passed (gzip size reporting disabled
  to fit the build runner).
- 30 focused frontend tests and 3 Python preview filename tests passed.
- A headless Chromium smoke test opened History from a timestamp link, selected a
  second camera and switched to Original. Both generated 1280×720 HLS videos
  loaded from their respective main-stream routes and played in sync. A separate
  run verified that a restricted profile could not open the other camera's link.
- The smoke used synthetic media and local API responses, not a deployed Frigate
  server, live cameras, production nginx or a Docker image.
