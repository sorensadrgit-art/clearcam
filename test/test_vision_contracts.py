"""Run from ClearCam root in a disposable environment with requirements.txt installed."""

import ast
import collections
import json
import os
import runpy
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

os.environ.setdefault("DEV", "PYTHON")
os.environ.setdefault("CACHELEVEL", "0")
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import cv2
import numpy as np
from tinygrad import Tensor

from detection import yolov9 as y
from models.adaface import BasicBlockIR_tiny, MaxPool2d
from ocsort_tracker import association
from ocsort_tracker import ocsort as oc
from utils import clip_tokenizer as tok
from utils import helpers as h


class VisionContracts(unittest.TestCase):
    def test_db_in_new_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.chdir(tmp)
            try:
                runpy.run_path(str(ROOT / "test/test_db.py"), run_name="__main__")
            finally:
                from utils import db

                if db._db_connection:
                    db._db_connection.close()
                os.chdir(ROOT)

    def test_track_acquisition_occlusion_and_reacquisition(self):
        tracker = oc.OCSort(min_hits=1)
        box = np.array([[10.0, 15.0, 40.0, 65.0, 0.95, 1.0]])
        first = tracker.update(box)[0]
        np.testing.assert_allclose(first.tlbr, box[0, :4], atol=0.001)
        np.testing.assert_allclose(first.to_xyah(), [25, 40, 0.6, 50], atol=0.001)
        np.testing.assert_allclose(first.tlwh_to_tlbr(first.tlbr_to_tlwh(first.tlbr)), first.tlbr)
        for i in range(5):
            tracker.update(box)
        tracker.update(np.empty((0, 6)))
        self.assertEqual(tracker.update(box)[0].track_id, first.track_id)
        self.assertEqual(
            association.linear_assignment(np.array([[0.0, 1.0], [1.0, 0.0]])).tolist(), [[0, 0], [1, 1]]
        )
        np.testing.assert_allclose(association.iou_batch(box, box), [[1]])

    def test_tokenizer_multilingual_roundtrip(self):
        tok.default_bpe.cache_clear()
        tok.bytes_to_unicode.cache_clear()
        codec = tok.SimpleTokenizer(bpe_path=tok.default_bpe())
        self.assertEqual(codec.decode(codec.encode("CAFÉ 42")).replace(" ", "").lower(), "café42")
        self.assertEqual(tok.get_clean_fn("canonicalize")("Hello!"), "hello")
        self.assertEqual(tok.get_clean_fn("whitespace")("hello   world"), "hello world")

    def test_png_and_overlay(self):
        source = ROOT / "clearcam.py"
        tree = ast.parse(source.read_bytes())
        tree.body = [
            n
            for n in tree.body
            if isinstance(n, ast.FunctionDef)
            and n.name in {"draw_predictions", "write_png", "draw_rectangle_numpy", "is_bright_color"}
        ]
        env = dict(cv2=cv2, np=np, struct=struct, zlib=zlib, class_labels=["fixture"])
        exec(compile(tree, str(source), "exec"), env)
        img = np.zeros((64, 96, 3), np.uint8)
        env["draw_predictions"](img, [(2, 25, 55, 55, 0.8, 0, 1)], {"fixture": (0, 30, 250)})
        self.assertTrue(img.any())
        with tempfile.TemporaryDirectory() as tmp:
            file = str(Path(tmp, "out.png"))
            env["write_png"](file, img)
            np.testing.assert_array_equal(cv2.imread(file), img)

    def test_shape_and_feature_contracts(self):
        x = Tensor.ones(1, 32, 16, 16)
        self.assertEqual(y.autopad(3), 1)
        self.assertEqual(h.resize(Tensor.ones(8, 8, 3), (6, 4)).shape, (4, 6, 3))
        for cls in (h.Seq, y.Sequential):
            seq = cls(1)
            seq[0] = y.Silence()
            self.assertEqual(len(seq), 1)
            self.assertIs(seq[0](x), x)
            self.assertIs(seq(x), x)
        self.assertEqual(y.Upsample()(x).shape, (1, 32, 32, 32))
        self.assertEqual(y.Concat()([x, x]).shape, (1, 64, 16, 16))
        self.assertEqual(MaxPool2d()(x).shape, (1, 32, 8, 8))
        self.assertEqual(BasicBlockIR_tiny(32, 32, 1)(x).shape, x.shape)
        for block in [
            y.Conv(32, 32, 3, padding=1),
            y.RepNBottleneck(32),
            y.RepNCSP(32, 16),
            y.RepNCSPELAN4(32, 8, 32),
            y.SP(),
            y.ELAN1(),
        ]:
            with self.subTest(block=type(block).__name__):
                self.assertEqual(block(x).shape, x.shape)
        self.assertEqual(y.CBFuse(idx=[0])([(x,), x]).shape, x.shape)
        inputs = [Tensor.ones(1, c, r, r) for c, r in [(64, 4), (96, 2), (128, 1)]]
        self.assertEqual(y.DDetect()(inputs)[0].shape, (1, 84, 21))
        self.assertEqual(y.DFL(16)(Tensor.zeros(1, 64, 20)).shape, (1, 4, 20))
        self.assertEqual(y.ADown(16)(x).shape[2:], (8, 8))
        self.assertEqual(y.AConv(32, 32, 3, stride=2, padding=1)(x).shape[2:], (8, 8))
        self.assertEqual(y.SPPELAN()(Tensor.ones(1, 128, 8, 8)).shape[2:], (8, 8))
        self.assertEqual(y.CBLinear(32, 32, [16, 16])(x)[0].shape, (1, 16, 16, 16))

    def test_duplicate_suppression_and_box_clipping(self):
        boxes = np.array([[-1.0, 2.0, 12.0, 22.0]])
        y.clip_boxes(boxes, (20, 10))
        np.testing.assert_equal(boxes, [[0.0, 2.0, 10.0, 20.0]])
        result = y.postprocess(
            Tensor([[[5.0, 5.0], [6.0, 6.0], [2.0, 2.0], [4.0, 4.0], [0.95, 0.85], [0.1, 0.1]]]), max_det=2
        )
        self.assertEqual(result.shape, (1, 2, 6))
        np.testing.assert_allclose(result.numpy()[0, :, 4], [0.95, 0], atol=0.001)

    def test_vision_language_tokens_and_geometry(self):
        from llm import qwen3vl as q

        tokens = list(tok.bytes_to_unicode().values()) + ["<|im_start|>", "<|im_end|>"]
        codec = q.SimpleTokenizer.from_gguf_kv(
            {
                "tokenizer.ggml.tokens": tokens,
                "tokenizer.ggml.token_type": [1] * 256 + [3, 3],
                "tokenizer.ggml.pre": "qwen2",
                "tokenizer.ggml.eos_token_id": 257,
            }
        )
        self.assertEqual(codec.prefix(), [])
        self.assertTrue(codec.is_end(codec.end_turn()[0]))
        self.assertEqual(codec.decode(codec.role("user")), "<|im_start|>user\n")
        decode = codec.stream_decoder()
        self.assertEqual("".join(decode(i) for i in codec.encode("hello 日本")) + decode(), "hello 日本")
        self.assertEqual(q.get_vision_position_ids(4, 4, 2).shape, (16, 2))
        indices, weights = q.get_vision_bilinear_indices_and_weights(4, 4, 4, 2)
        self.assertEqual(indices.shape, (4, 16))
        np.testing.assert_allclose(
            (Tensor([0.0]) + weights).realize().numpy().sum(0), np.ones(16), atol=1e-5
        )
        x = Tensor.ones(2, 4)
        self.assertEqual(q.apply_rotary_pos_emb_vision(x, x, x, x)[0].shape, (2, 4))
        self.assertEqual(q.meshgrid(Tensor.arange(3), Tensor.arange(2))[0].shape, (6, 1))

    def test_gguf_header_and_tensor_math(self):
        import io

        from utils import gguf as g
        from utils import model as m

        self.assertEqual(g.gguf_load(Tensor(struct.pack("<4siqq", b"GGUF", 3, 0, 0))), ({}, {}))
        self.assertEqual(g.read_str(io.BytesIO(struct.pack("<Q", 2) + b"ok")), "ok")
        self.assertEqual(g.read_arr(io.BytesIO(struct.pack("<iQii", 5, 2, 1, 3))), [1, 3])
        self.assertEqual(len(g._gguf_split_paths(Path("x-00001-of-00002.gguf"), {"split.count": 2})), 2)
        self.assertEqual(g.ggml_data_to_tensor(Tensor(struct.pack("<f", 2.5)), 1, 0).item(), 2.5)
        self.assertEqual(g._ggml_iq_grid("PYTHON", (513,), (1, 2)).tolist(), [[1.0, 2.0]])
        freq = m.precompute_freqs_cis(4, 2)
        self.assertEqual(m.apply_rope(Tensor.ones(1, 1, 2, 4), freq).shape, (1, 1, 2, 4))
        values, sel = m.pairwise_topk(Tensor([[[1.0, 5.0, 3.0]]]), 2)
        self.assertEqual(values.tolist(), [[[3.0, 5.0]]])
        self.assertEqual(m.ExpertWeights(3, 4, 2)(sel, Tensor.ones(1, 1, 1, 4)).shape, (1, 1, 2, 2))

    def test_local_embedding_search_and_preprocessing(self):
        from types import ModuleType
        from unittest.mock import patch

        fake = ModuleType("clearcam")
        fake.event_img_info = lambda name: {"object_id": int(name.split("_")[1])}
        with patch.dict(sys.modules, {"clearcam": fake}):
            from models import objects
        with tempfile.TemporaryDirectory() as tmp:
            finder = objects.ObjectFinder(tmp)
            self.assertEqual(finder.find_object_folders(tmp), [])
            finder._load_all_embeddings()
            finder.image_embeddings = {
                f"/cameras/a/objects/video/{i}_1_2.jpg": np.array([i, 0]) for i in [1, 2]
            }
            self.assertEqual(
                finder.search(cam_name="a", text_embedding=np.array([1, 0])),
                [("/cameras/a/objects/video/2_1_2.jpg", 2)],
            )
            image = cv2.imencode(".png", np.zeros((112, 112, 3), np.uint8))[1].tobytes()
            finder.model = objects.OpenCLIP.__new__(objects.OpenCLIP)
            self.assertEqual(finder.preprocess_clip(image).shape, (3, 224, 224))
            self.assertEqual(finder.preprocess_face(image).shape, (112, 112, 3))
            finder.turn_off_clip()
            finder.turn_off_face()
            self.assertFalse(finder.clip or finder.face)

    def test_local_file_roundtrip_envelope(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp, "sample"), Path(tmp, "wrapped")
            src.write_bytes(b"fixture")
            self.assertTrue(h.encrypt_file(src, dst, "synthetic"))
            self.assertEqual(len(dst.read_bytes()), 32)
            self.assertEqual(src.read_bytes(), b"fixture")

    def test_detector_graph_without_downloads(self):
        from unittest.mock import patch

        with (
            patch.object(y, "fetch", return_value=None),
            patch.object(y, "safe_load", return_value={}),
            patch.object(y, "load_state_dict"),
        ):
            detector = y.YOLOv9("t", res=160)
        image = np.zeros((80, 160, 3), np.uint8)
        self.assertEqual(detector.cv2_preprocess(image).shape, (160, 160, 3))
        self.assertEqual(detector.preprocess(Tensor(image)).shape, (96, 160, 3))
        self.assertEqual(detector(Tensor.zeros(160, 160, 3), image.shape).shape, (300, 6))

    def test_face_network_graphs_without_weights_or_photos(self):
        from unittest.mock import patch

        from models import adaface, blazeface

        with (
            patch.object(adaface, "fetch", return_value=None),
            patch.object(adaface, "safe_load", return_value={}),
            patch.object(adaface, "load_state_dict"),
        ):
            model = adaface.ADAFACE()
        self.assertEqual(model(Tensor.zeros(112, 112, 3)).shape, (1, 512))
        with (
            patch.object(blazeface, "safe_load", return_value={}),
            patch.object(blazeface, "load_state_dict"),
        ):
            detector = blazeface.BlazeFace()
        boxes, scores = detector.forward(Tensor.zeros(1, 3, 256, 256))
        entries = detector._tensors_to_detections(boxes, scores, detector.anchors)
        self.assertEqual(entries.shape, (896, 17))
        self.assertEqual(detector.postprocess(entries).shape[-1], 17)

    def test_small_transformer_graph_and_cache(self):
        from utils import model as m

        config = m.TransformerConfig(1, 8, 16, 2, 2, 1e-5, 32, 4, 10000, 4, 4, max_context=8)
        model = m.Transformer(config)
        self.assertEqual(model.get_start_pos([1, 2]), 0)
        self.assertEqual(model.forward(Tensor([[1, 2]]), 0, Tensor([0.7])).shape, (1, 1))
        self.assertEqual(model.blk[0]._state_reset_ops(), [])

    def test_small_visual_transformer_blocks(self):
        from llm import qwen3vl as q

        kv = {
            "clip.vision." + key: val
            for key, val in dict(
                embedding_length=8, block_count=1, is_deepstack_layers=[True], feed_forward_length=16
            ).items()
        }
        kv["clip.vision.attention.head_count"] = 2
        weights = {
            "v." + key: Tensor.zeros(*shape)
            for key, shape in {
                "patch_embd.weight": (8, 3, 2, 2),
                "patch_embd.weight.1": (8, 3, 2, 2),
                "position_embd.weight": (16, 8),
                "post_ln.weight": (8,),
                "blk.0.attn_qkv.weight": (24, 8),
                "deepstack.0.fc1.weight": (8, 8),
                "deepstack.0.fc2.weight": (8, 8),
                "deepstack.0.norm.weight": (8,),
            }.items()
        }
        model = q.Qwen3VisBlocks(kv, weights)
        states = model.blk[0](Tensor.zeros(4, 8), (Tensor.ones(4, 1, 4), Tensor.zeros(4, 1, 4)))
        self.assertEqual(model.deepstack[0](states).shape, (4, 8))

    def test_isolated_capture_and_http_handlers(self):
        import io
        import pickle
        import shutil
        import threading
        import urllib.parse
        import uuid
        from datetime import datetime, time
        from types import SimpleNamespace
        from unittest.mock import MagicMock, Mock

        class Handler:
            def __init__(self):
                self.wfile = io.BytesIO()
                self.send_response = Mock()
                self.send_header = Mock()
                self.end_headers = Mock()
                self.send_error = Mock()

        class Server:
            def __init__(self, *args):
                pass

        class Threads:
            pass

        source = ROOT / "clearcam.py"
        tree = ast.parse(source.read_bytes())
        tree.body = [n for n in tree.body if isinstance(n, (ast.ClassDef, ast.FunctionDef))]
        with tempfile.TemporaryDirectory() as tmp:
            old = Path.cwd()
            os.chdir(tmp)
            self.addCleanup(os.chdir, old)
            try:
                env = dict(
                    BASE_DIR=Path(tmp),
                    Path=Path,
                    os=os,
                    uuid=uuid,
                    datetime=datetime,
                    time_obj=time,
                    deque=collections.deque,
                    defaultdict=collections.defaultdict,
                    shutil=shutil,
                    threading=Mock(),
                    cv2=SimpleNamespace(**vars(cv2)),
                    ocsort=oc,
                    np=np,
                    Tensor=Tensor,
                    database=Mock(),
                    socket=Mock(),
                    json=json,
                    pickle=pickle,
                    alerts_on={},
                    time=Mock(),
                    MAIN_LOOP_FRESH_WAIT=10,
                    FRESH_SEGMENT_WAIT=60,
                    ThreadingMixIn=Threads,
                    HTTPServer=Server,
                    BaseHTTPRequestHandler=Handler,
                    parse_qs=urllib.parse.parse_qs,
                    unquote=urllib.parse.unquote,
                    urlparse=urllib.parse.urlparse,
                    quote=urllib.parse.quote,
                    urllib=MagicMock(),
                    object_finder=Mock(),
                    object_queue=[],
                    model=Mock(),
                    jit_infer=Mock(),
                    jit_cache={},
                    yolo_jit_cache={},
                    classes=None,
                )
                exec(compile(tree, str(source), "exec"), env)
                env["time"].time.return_value = 10
                env["threading"].Lock = threading.Lock
                env["global_settings"] = env["GlobalSettings"]()
                env["set_settings"](env["GlobalSettings"](userID="fixture"))
                self.assertIsNone(env["global_settings"].userID)
                env["socket"].socket.return_value.connect.side_effect = OSError
                self.assertEqual(env["get_lan_ip"](), "127.0.0.1")
                db = env["database"]
                db.run_get.return_value = {}
                env["_get_stream_resolution"] = lambda src: (320, 240)
                v = env["VideoCapture"]()
                v._open_ffmpeg = Mock()
                v.init_cam("a", "fixture.mp4")
                self.assertTrue(v.vod["a"])
                self.assertEqual(v.current_stream_dir_raw["a"].name, "video")
                v.process_frame("a")
                env["cv2"].VideoCapture = Mock()
                env["cv2"].VideoCapture.return_value.read.return_value = (False, None)
                v.process_frame_vod("a")
                self.assertFalse(v.running["a"])
                img = np.zeros((240, 320, 3), np.uint8)
                v.last_frames["a"].append(img)
                v.save_object(
                    SimpleNamespace(tlwh=[60, 60, 80, 80], score=0.9, class_id=1, track_id=1), cam_name="a"
                )
                path = next(Path(tmp).rglob("*.jpg"))
                self.assertTrue(path.stat().st_size)
                env["object_queue"].append(path)
                env["check_clip_alerts"](None)
                self.assertIsNone(env["get_embeddings"](str(path), preproc=lambda img: None))
                env["model"].cv2_preprocess.return_value = img
                env["jit_infer"].return_value.numpy.return_value = np.empty((0, 6))
                self.assertEqual(v.run_inference(img, "a").size, 0)
                v.reset_vod("a")
                self.assertFalse(path.exists())
                response = env["urllib"].request.urlopen.return_value.__enter__.return_value
                response.status = 200
                response.read.return_value = b'{"upload_link":"fixture","alerts_on":1}'
                v.check_upload_link("a")
                self.assertEqual(v.live_link["a"], "fixture")
                env["export_clip"] = lambda _, dst, live: dst.write_bytes(b"fixture")
                env["encrypt_file"] = lambda src, dst, key: dst.write_bytes(b"wrapped")
                env["upload_to_r2"] = Mock()
                v.upload_live_segment("fixture", "a")
                env["upload_to_r2"].assert_called_once()
                env["process_queue"] = Mock(side_effect=StopIteration)
                with self.assertRaises(StopIteration):
                    v.start()
                env["time"].sleep.side_effect = StopIteration
                with self.assertRaises(StopIteration):
                    env["schedule_daily_restart"](v, (12, 0))
                self.assertGreater(env["time"].sleep.call_args.args[0], 0)
                db.run_get.return_value = {"all": 1}
                server = env["ThreadedHTTPServer"](None, None)
                server.cleanup_stop_event.is_set.side_effect = [False, True]
                server.max_gb = -1
                server._cleanup_task()
                self.assertFalse(v.current_stream_dir_raw["a"].exists())
                handler = env["HLSRequestHandler"]()
                handler.log_message("fixture")
                handler.server = server
                handler.path = "/get_max_storage"
                handler.do_GET()
                self.assertEqual(json.loads(handler.wfile.getvalue()), {"max_gb": -1})
                handler.path = "/analyse-footage"
                handler.do_POST()
                handler.send_error.assert_called_once_with(400, "Missing filename")
                self.assertEqual(handler.get_camera_path("a"), Path(tmp) / "cameras/a/streams")
                handler.wfile = io.BytesIO()
                handler.send_results([(str(path), 0.8)])
                self.assertEqual(json.loads(handler.wfile.getvalue())["count"], 1)
            finally:
                os.chdir(old)

    def test_local_motion_entry(self):
        import http.server
        from unittest.mock import patch

        with (
            patch.object(sys, "argv", ["serve.py", "--anatomy-dev"]),
            patch("os.chdir"),
            patch.object(http.server, "ThreadingHTTPServer") as server,
        ):
            runpy.run_path(str(ROOT / "apps/kinelab-motion/serve.py"), run_name="__main__")
            self.assertEqual(server.call_args.args[0], ("127.0.0.1", 4173))
            server.return_value.__enter__.return_value.serve_forever.assert_called_once()

    def test_alternate_attention_and_generation(self):
        from dataclasses import replace
        from unittest.mock import Mock, patch

        from utils import gguf
        from utils import model as m

        config = m.TransformerConfig(1, 8, 16, 2, 2, 1e-5, 32, 4, 10000, 2, 4, max_context=8)
        x = Tensor.ones(1, 1, 8)
        abstract = m.FFNBlock(config)
        with self.assertRaises(NotImplementedError):
            abstract._init_state(x)
        with self.assertRaises(NotImplementedError):
            abstract._attention(x, 0)
        mla = m.MLATransformerBlock(replace(config, kv_lora_rank=4))
        mla._init_state(x)
        self.assertEqual(mla._attention(x, 0).shape, x.shape)
        block = m.GatedDeltaNetBlock(config, m.SSMConfig(4, 4, 2, 2, 8))
        self.assertEqual(block._reusable_prefix_len(1, 2), 0)
        block._init_state(x)
        self.assertEqual(block._attention(x, 0).shape, x.shape)
        self.assertEqual(len(block._state_reset_ops()), 2)
        model = m.Transformer(config)
        model.prefill_jit = Mock(return_value=Tensor([[7]]))
        self.assertEqual(next(model.generate([1, 2], chunk_size=2)), 7)
        with patch.object(m, "gguf_load", return_value=({}, {})), self.assertRaises(KeyError):
            m.Transformer.from_gguf("fixture")
        self.assertEqual(gguf.ggml_data_to_tensor(Tensor(bytes(18)), 32, 2).numel(), 32)

    def test_export_and_delivery_with_fake_transport(self):
        import http.client
        import io
        import urllib.request
        from datetime import datetime
        from unittest.mock import Mock, patch

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(h, "BASE_DIR", Path(tmp)),
            patch.object(h.shutil, "which", return_value="ffmpeg"),
        ):
            self.assertEqual(h.find_ffmpeg(), "ffmpeg")
            frame = cv2.imencode(".png", np.zeros((256, 256, 3), np.uint8))[1]
            self.assertTrue(h.draw_bounding_boxes(frame, [[12, 42, 80, 80, 0.9, 0, 1]], ["fixture"]).any())
            streams = Path(tmp, "cameras", "a", "streams", datetime.now().strftime("%Y-%m-%d"))
            streams.mkdir(parents=True)
            (streams / "init.mp4").write_bytes(b"init")
            (streams / "s.m4s").write_bytes(b"body")

            def fake_encoder(args, **kw):
                Path(args[-1]).write_bytes(Path(args[args.index("-i") + 1]).read_bytes())

            with (
                patch.object(h.subprocess, "run", side_effect=fake_encoder),
                patch.object(urllib.request, "urlopen") as request,
            ):
                request.return_value.__enter__.return_value.status = 503
                h.export_and_upload("a", "fixture.png", "fixture", "fixture", start=0)
                request.assert_called_once()
                self.assertFalse((streams / ".export_combined.mp4").exists())
                self.assertTrue(list(Path(tmp).rglob("*.aes")))
            with patch.object(http.client, "HTTPSConnection") as conn, patch.object(h.selfnotify, "send"):
                conn.return_value.getresponse.return_value.read.return_value = b"ok"
                h.send_notif("fixture", text="hello", host="https://example.invalid")
                _, endpoint, body, headers = conn.return_value.request.call_args.args
                self.assertEqual(endpoint, "/send")
                self.assertIn(b"hello", body)
                source = ROOT / "utils/sample_server.py"
                tree = ast.parse(source.read_bytes())
                tree.body = [n for n in tree.body if not isinstance(n, ast.Expr)]
                env = {}
                exec(compile(tree, str(source), "exec"), env)
                handler = Mock(headers=headers, path="/send", rfile=io.BytesIO(body))
                env["Handler"].do_POST(handler)
                handler.send_response.assert_called_once_with(200)
                self.assertIn(b"hello", conn.return_value.request.call_args.kwargs["body"])
        cache = {}
        self.assertEqual(h.jit_infer(lambda x: x + 1, Tensor([1]), jit_cache=cache).item(), 2)
        self.assertEqual(len(cache), 1)

    def test_qwen_orchestration_with_synthetic_tokens(self):
        from unittest.mock import Mock, patch

        from llm import qwen3vl as q

        language = Mock()
        tokenizer = Mock(eos_id=7)
        tokenizer.encode.return_value = [1, 2]
        with (
            patch.object(q, "fetch"),
            patch.object(q.Transformer, "from_gguf", return_value=(language, {})),
            patch.object(q.SimpleTokenizer, "from_gguf_kv", return_value=tokenizer),
            patch.object(q, "Qwen3VLVis"),
        ):
            model = q.Qwen3VL(res=(32, 32))
            model.prewarm()
            self.assertEqual(model.vis.prefill.call_count, 2)
            language.prefill_jit.return_value = Tensor([[7]])
            model.generate("test", image=np.zeros((32, 32, 3)), reset=True)
            self.assertEqual(model.start_pos, 11)
        kv = {
            "clip.vision." + k: v
            for k, v in dict(
                spatial_merge_size=2,
                patch_size=16,
                image_mean=[0] * 3,
                image_std=[1] * 3,
                embedding_length=8,
                feed_forward_length=32,
                block_count=0,
                is_deepstack_layers=[],
            ).items()
        }
        shapes = {
            "v.patch_embd.weight": (8, 3, 16, 16),
            "v.patch_embd.weight.1": (8, 3, 16, 16),
            "v.position_embd.weight": (4, 8),
            "v.post_ln.weight": (8,),
            "mm.0.weight": (8, 32),
            "mm.2.weight": (8, 8),
        }
        with (
            patch.object(q, "fetch"),
            patch.object(
                q, "gguf_load", return_value=(kv, {k: Tensor.zeros(*s) for k, s in shapes.items()})
            ),
            patch.object(q, "load_state_dict"),
        ):
            vision = q.Qwen3VLVis(tokenizer, res=[31, 32])
        self.assertEqual(vision.forward(Tensor.zeros(4, 1536), [2, 2])[0].shape, (1, 8))
        language.blk = []
        language.token_embd.return_value = Tensor.zeros(1, 5, 8)
        with patch.object(Tensor, "realize", lambda self, *args, **kwargs: self):
            vision(language, np.zeros((32, 32, 3), np.uint8), 0)
        language.token_embd.assert_called_once()

    def test_synthetic_clip_and_face_paths(self):
        from types import ModuleType
        from unittest.mock import Mock, patch

        fake = ModuleType("clearcam")
        fake.event_img_info = Mock()
        with patch.dict(sys.modules, {"clearcam": fake}):
            from models import blazeface, objects
        finder = objects.ObjectFinder()
        with (
            patch.object(objects, "fetch"),
            patch.object(objects, "safe_load", return_value={}),
            patch.object(objects, "load_state_dict"),
        ):
            finder.init_clip(prewarm=False)
        with (
            patch.object(objects, "ADAFACE"),
            patch.object(blazeface, "safe_load", return_value={}),
            patch.object(blazeface, "load_state_dict"),
        ):
            finder.init_face()
        self.assertTrue(finder.clip and finder.face)
        # Trace one attention block on each branch without realizing a full model.
        model = finder.model
        model.resblocks_img = model.resblocks_img[:1]
        model.resblocks = model.resblocks[:1]
        self.assertEqual(model(Tensor.ones(3, 224, 224)).shape, (1, 768))
        with patch.object(objects, "encode_text", objects.encode_text.fxn):
            self.assertEqual(model._encode_text("fixture").shape, (768,))
        detector = finder.blazeface
        graph = blazeface.BlazeFace.__dict__["__call__"].fxn
        self.assertEqual(graph(detector, Tensor.zeros(256, 256, 3)).shape[-1], 17)
        with patch.object(
            blazeface.BlazeFace, "__call__", return_value=Tensor(np.zeros((1, 17), np.float32))
        ):
            self.assertIsNone(detector.preprocess(np.zeros((240, 320, 3), np.uint8)))


if __name__ == "__main__":
    unittest.main()
