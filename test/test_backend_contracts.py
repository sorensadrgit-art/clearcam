"""Synthetic ClearCam contracts. Like restart_harness, do not import the live server."""
import ast
import queue
import re
import sys
import tempfile
import unittest
from collections import defaultdict, deque
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

SOURCE = Path(__file__).resolve().parents[1] / "clearcam.py"


def load_helpers():
    names = {
        "RollingClassCounter", "is_bright_color", "point_not_in_polygon", "event_img_info",
        "image_sort_key", "GlobalSettings", "secret_settings", "_get_stream_resolution",
        "run_encode_text", "run_search", "run_clip", "is_vod", "get_executable_args",
        "process_queue", "add_to_queue", "upload_to_r2",
    }
    tree = ast.parse(SOURCE.read_text(encoding="utf-8"))
    tree.body = [n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.ClassDef)) and n.name in names]
    env = dict(defaultdict=defaultdict, deque=deque, time=Mock(), alerts_on={"fixture": True},
               re=re, datetime=datetime, subprocess=Mock(), find_ffmpeg=lambda: "fake",
               Path=Path, sys=sys, queue=queue, task_queue=queue.Queue(), http=Mock(), urllib=Mock())
    exec(compile(tree, str(SOURCE), "exec"), env)
    return env


class BackendContracts(unittest.TestCase):
    def setUp(self):
        self.env = load_helpers()
        self.api = SimpleNamespace(**self.env)

    def test_counter_expiry_class_filter_and_schedule(self):
        api = self.api
        counter = api.RollingClassCounter(window_seconds=5, classes=[1], max=2, cam_name="fixture")
        api.time.localtime.return_value = SimpleNamespace(tm_hour=12, tm_min=0, tm_sec=0, tm_wday=1)
        self.assertTrue(counter.is_active())
        api.time.time.return_value = 0
        counter.add(1)
        counter.add(2)
        api.time.time.return_value = 5
        counter.add(1)
        self.assertEqual(counter.get_counts(), ({1: 2}, True))
        api.time.time.return_value = 6
        self.assertEqual(counter.get_counts(), ({1: 1}, False))
        counter.reset_counts()
        self.assertEqual(counter.get_counts(), ({}, False))

    def test_geometry_color_and_event_index(self):
        api = self.api
        box = [(0, 0), (5, 0), (5, 5), (0, 5)]
        self.assertTrue(api.point_not_in_polygon([(8, 8)], box))
        self.assertFalse(api.point_not_in_polygon([(8, 8), (2, 2)], box))
        self.assertFalse(api.is_bright_color((0, 0, 0)))
        self.assertTrue(api.is_bright_color((255, 255, 255)))
        self.assertEqual(api.event_img_info("123.4_7_9_img.jpg"), dict(ts=123, object_id=7, class_id=9))
        self.assertEqual(api.image_sort_key(dict(folder="unknown", timestamp=1)), -1)
        self.assertGreater(api.image_sort_key(dict(folder="2026-01-01", timestamp=1)), 0)

    def test_legacy_settings_and_public_projection(self):
        settings = self.api.GlobalSettings(userID="fixture", key="fixture")
        del settings.server_url, settings.qwen_prompt
        settings.__setstate__({"model_size": "s"})
        self.assertTrue(settings.clearcam_user())
        public = self.api.secret_settings(settings)
        self.assertIs(public.key, True)
        self.assertIs(public.userID, True)
        self.assertEqual(public.model_size, "s")
        self.assertEqual(public.server_url, self.api.GlobalSettings().server_url)

    def test_synthetic_stream_metadata_and_command(self):
        api = self.api
        api.subprocess.run.return_value.stderr = "Video: h264, yuv420p, 1280x720"
        self.assertEqual(api._get_stream_resolution("fixture"), (1280, 720))
        api.subprocess.run.side_effect = TimeoutError
        self.assertEqual(api._get_stream_resolution("fixture"), (1920, 1080))
        with tempfile.TemporaryDirectory() as tmp:
            self.env["Path"] = lambda *parts: Path(tmp, *parts)
            self.assertFalse(api.is_vod("fixture"))
            Path(tmp, "data/cameras/fixture/streams/video").mkdir(parents=True)
            self.assertTrue(api.is_vod("fixture"))
        self.assertEqual(api.get_executable_args()[1], sys.argv[1:])

    def test_clip_query_and_missing_preprocessing(self):
        clip = Mock()
        clip.model._encode_text.return_value = [1]
        clip.search.return_value = ["match"]
        self.assertEqual(self.api.run_encode_text(clip, "fixture"), [1])
        clip.model._encode_text.assert_called_once_with("fixture", realize=True)
        self.assertEqual(self.api.run_search(clip, [1], 1, "cam", "day"), ["match"])
        clip.preprocess_face.return_value = clip.preprocess_clip.return_value = None
        for face in (True, False):
            self.assertEqual(self.api.run_clip(clip, None, 1, "cam", "day", face), [])
        clip.search.assert_called_once()

    def test_queue_returns_worker_result(self):
        api = self.api
        # Synchronously drain on submit so a worker failure cannot strand a thread.
        submit = api.task_queue.put
        def drain(item):
            submit(item)
            api.process_queue()
        api.task_queue.put = drain
        self.assertEqual(api.add_to_queue(pow, 2, 3), 8)
        self.assertIsNone(api.process_queue())

    def test_upload_response_contract_without_network(self):
        api = self.api
        api.urllib.parse.urlparse.return_value = SimpleNamespace(
            scheme="https", netloc="example.invalid", path="/fixture", query="v=1")
        connection = api.http.client.HTTPSConnection.return_value
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "fixture")
            path.write_bytes(b"test")
            for status in (204, 503):
                connection.getresponse.return_value.status = status
                self.assertEqual(api.upload_to_r2(path, "https://example.invalid/fixture?v=1"), status == 204)
                self.assertEqual(connection.request.call_args.kwargs["headers"]["Content-Length"], "4")


if __name__ == "__main__":
    unittest.main()
