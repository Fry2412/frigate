"""Regression tests for exact ownership of cached preview filenames."""

import unittest

from frigate.util.preview_file import is_camera_preview_frame


class TestPreviewFrameIdentity(unittest.TestCase):
    def test_exact_camera_even_with_hyphens(self):
        for camera in ("front", "front-door", "cam-2"):
            with self.subTest(camera=camera):
                self.assertTrue(
                    is_camera_preview_frame(
                        f"preview_{camera}-1700000000.1.webp", camera
                    )
                )

    def test_similar_camera_names_are_different(self):
        self.assertFalse(
            is_camera_preview_frame("preview_front-door-1700000000.webp", "front")
        )
        self.assertFalse(
            is_camera_preview_frame("preview_cam-2-1700000000.webp", "cam")
        )
        self.assertFalse(
            is_camera_preview_frame("preview_cam-1700000000.webp", "cam-2")
        )

    def test_non_frame_filenames_are_excluded(self):
        self.assertFalse(is_camera_preview_frame("preview_front", "front"))
        self.assertFalse(
            is_camera_preview_frame("preview_front-1700000000.jpg", "front")
        )
