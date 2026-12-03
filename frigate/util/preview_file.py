"""Filename identity for cached camera previews."""

from frigate.const import PREVIEW_FRAME_TYPE


def is_camera_preview_frame(file_name: str, camera: str) -> bool:
    """Match the exact camera, including names with hyphens."""
    stem, sep, timestamp = file_name.rpartition("-")
    return (
        sep == "-"
        and stem == f"preview_{camera}"
        and timestamp.endswith(f".{PREVIEW_FRAME_TYPE}")
    )
