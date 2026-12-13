"""Stream restart tests for clearcam.py -- freshness rule, per-camera lock, wait budgets.

The real methods run here. VideoCapture is extracted from source with ast so that no module-level
side effect fires (no DB, no model download, no HTTP server); only subprocess.Popen, find_ffmpeg
and the stream dir are stubbed. The freshness predicate, the RLock and the budget arithmetic are
the shipped code, so a regression in any of them fails this file. Prints are captured per instance
(a private `print` in the extracted namespace) rather than by redirecting sys.stdout, which is
process-global and unsafe when a case runs restarts on threads.

Coverage limits: the frame_loop stand-down path (non-blocking acquire when a restart is already in
flight) needs the numpy/cv2 frame machinery and is not exercised here. Nothing here runs ffmpeg.

Run: python test/test_stream_restart.py
"""
import ast, builtins, io, os, sys, tempfile, threading, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "clearcam.py"


class FakeProc:
  def __init__(self, rc=None, out=b"", raise_on_wait=None, role=None):
    self._rc, self.killed, self.terminated, self.waits, self.role = rc, 0, 0, [], role
    self._raise_on_wait = raise_on_wait
    self.stdout = io.BytesIO(out)
  def poll(self): return self._rc
  def kill(self): self.killed += 1
  def terminate(self): self.terminated += 1
  def wait(self, timeout=None):
    self.waits.append(timeout)
    if self._raise_on_wait: raise self._raise_on_wait
    return self._rc


class Timeout(Exception):
  """Stands in for subprocess.TimeoutExpired."""


class StubSubprocess:
  """The reader is the only Popen with stdout=PIPE; everything else is the HLS writer."""
  PIPE, DEVNULL, TimeoutExpired = object(), object(), Timeout
  def __init__(self, playlist, ready, writer_delay, rc, raise_on_wait):
    self.playlist, self.ready = playlist, ready
    self.writer_delay, self.rc, self.raise_on_wait = writer_delay, rc, raise_on_wait
    self.calls = []
  def Popen(self, args, **k):
    is_reader = k.get("stdout") is StubSubprocess.PIPE
    proc = FakeProc(rc=None if is_reader else self.rc, raise_on_wait=self.raise_on_wait,
                    role="reader" if is_reader else "writer")
    if not is_reader and self.ready == "now": self.playlist.write_text("#EXTM3U\n#EXTINF:2,\ns0.m4s\n")
    elif not is_reader and self.ready == "delayed":
      threading.Timer(self.writer_delay,
                      lambda: self.playlist.write_text("#EXTM3U\n#EXTINF:2,\ns1.m4s\n")).start()
    self.calls.append(proc)
    return proc


def build(tmp, cam, ready="never", rc=None, writer_delay=0.0, raise_on_wait=None, old_procs=False,
          reader_raises=False):
  """A VideoCapture over stubbed processes. Returns (vc, subprocess_stub, playlist, printed_text)."""
  stream_dir = tmp / "data" / "cameras" / cam / "streams" / "2026-12-12"
  stream_dir.mkdir(parents=True, exist_ok=True)
  playlist = stream_dir / "stream.m3u8"
  stub = StubSubprocess(playlist, ready, writer_delay, rc, raise_on_wait)
  if reader_raises:
    real = stub.Popen
    def Popen(args, **k):
      if k.get("stdout") is StubSubprocess.PIPE: raise FileNotFoundError("no ffmpeg")
      return real(args, **k)
    stub.Popen = Popen

  printed = io.StringIO()
  safe_print = lambda *a, **k: printed.write(" ".join(str(x) for x in a) + "\n")
  bi = dict(vars(builtins)); bi["print"] = safe_print

  tree = ast.parse(SOURCE.read_text())
  node = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "VideoCapture")
  ns = {"__builtins__": bi, "subprocess": stub, "time": time, "threading": threading, "Path": Path,
        "BASE_DIR": tmp, "find_ffmpeg": lambda: "ffmpeg", "os": os}
  for n in tree.body:  # module constants used as default arguments
    if (isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name)
        and isinstance(n.value, ast.Constant)):
      ns.setdefault(n.targets[0].id, n.value.value)
  exec(compile(ast.Module(body=[node], type_ignores=[]), str(SOURCE), "exec"), ns)

  vc = ns["VideoCapture"].__new__(ns["VideoCapture"])
  for attr in ("proc", "hls_proc", "src", "vod", "start_time", "width", "height", "frame_num",
               "raw_frame", "ffmpeg_lock"):
    setattr(vc, attr, {})
  vc.src[cam], vc.vod[cam], vc.start_time[cam] = "https://example.test/index.m3u8", False, None
  vc.width[cam], vc.height[cam], vc.frame_num[cam] = 640, 480, 0
  vc._get_new_stream_dir = lambda cam_name: stream_dir
  if old_procs:
    vc.proc[cam] = FakeProc(out=b"\0", role="reader")
    vc.hls_proc[cam] = FakeProc(raise_on_wait=raise_on_wait, role="writer")
  return vc, stub, playlist, printed


def roles(stub): return [p.role for p in stub.calls]


def test_stale_same_day_playlist_is_not_accepted():
  """The bug this path exists for: an old non-empty playlist is not proof of a live stream."""
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    tmp = Path(td)
    stream_dir = tmp / "data" / "cameras" / "cam" / "streams" / "2026-12-12"
    stream_dir.mkdir(parents=True)
    pl = stream_dir / "stream.m3u8"
    pl.write_text("#EXTM3U\n#EXTINF:2,\nold.m4s\n")
    old = time.time() - 3600
    os.utime(pl, (old, old))
    vc, stub, pl, printed = build(tmp, "cam", ready="delayed", writer_delay=1.0)
    t0 = time.time(); vc._open_ffmpeg("cam"); waited = time.time() - t0
    out = printed.getvalue()
    assert waited >= 0.9, f"accepted a stale playlist after only {waited:.2f}s"
    assert roles(stub) == ["writer", "reader"], roles(stub)
    assert "not ready" not in out, out


def test_first_segment_written_at_restart_instant_is_accepted():
  """ext4 can stamp mtime ~1-2ms behind time.time(); a wall-clock-only rule stalls 60s here."""
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="now")
    t0 = time.time(); vc._open_ffmpeg("cam"); elapsed = time.time() - t0
    out = printed.getvalue()
    assert elapsed < 3.0, f"waited {elapsed:.1f}s for a segment written immediately"
    assert "not ready" not in out, out


def test_dead_writer_stops_the_wait_early():
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="never", rc=1)
    t0 = time.time(); vc._open_ffmpeg("cam"); elapsed = time.time() - t0
    out = printed.getvalue()
    assert elapsed < 3.0, f"waited {elapsed:.1f}s on an exited writer"
    assert "HLS writer exited (rc=1)" in out, out


def test_wait_budget_is_honoured_and_logged():
  """The main loop passes a short budget so one dead camera cannot stall every other camera."""
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="never")
    t0 = time.time(); vc._open_ffmpeg("cam", 1); elapsed = time.time() - t0
    out = printed.getvalue()
    assert 0.9 <= elapsed < 4.0, f"budget of 1s took {elapsed:.2f}s"
    assert "no segment muxed within 1s" in out, out
    assert roles(stub) == ["writer", "reader"], "the reader must still start"


def test_reader_spawn_failure_does_not_orphan_the_writer():
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="now", reader_raises=True)
    err = None
    try: vc._open_ffmpeg("cam")
    except BaseException as e: err = e  # noqa: BLE001 - the caller must still see this
    assert isinstance(err, FileNotFoundError), err
    writer = [p for p in stub.calls if p.role == "writer"][0]
    assert writer.terminated == 1, "orphaned writer: it would append to the playlist forever"


def test_old_writer_is_reaped_and_a_stuck_reap_is_reported():
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="now", old_procs=True,
                                  raise_on_wait=StubSubprocess.TimeoutExpired)
    vc._open_ffmpeg("cam")
    old = vc.hls_proc["cam"]
    assert old.waits == [5] and old.killed == 1, (old.waits, old.killed)
    assert "still running after 5s" in printed.getvalue(), printed.getvalue()


def test_restarts_of_one_camera_serialise():
  """No two entry points may be inside kill -> wait -> publish for the same camera at once."""
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="now")
    spans, guard = [], threading.Lock()
    def timed(cam_name):
      t0 = time.time(); time.sleep(0.4)
      with guard: spans.append((t0, time.time()))
      return pl.parent
    vc._get_new_stream_dir = timed
    threads = [threading.Thread(target=vc._open_ffmpeg, args=("cam", 0)) for _ in range(3)]
    [t.start() for t in threads]; [t.join() for t in threads]
    assert len(spans) == 3, spans
    s = sorted(spans)
    assert all(a[1] <= b[0] for a, b in zip(s, s[1:])), f"overlapping restarts: {s}"


def test_another_camera_is_not_queued_behind_a_restart():
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    tmp = Path(td)
    slow, s1, pl1, p1 = build(tmp, "slow", ready="now")
    fast, s2, pl2, p2 = build(tmp, "fast", ready="now")
    slow._get_new_stream_dir = lambda c: (time.sleep(1.0), pl1.parent)[1]
    th = threading.Thread(target=slow._open_ffmpeg, args=("slow", 0)); th.start()
    time.sleep(0.2)
    t0 = time.time(); fast._open_ffmpeg("fast"); waited = time.time() - t0
    th.join()
    assert waited < 1.0, f"second camera queued {waited:.2f}s behind the first"


def test_main_loop_paths_use_the_hand_off():
  """The stall is a call-site property: the camera loop and process_frame must not wait inline.

  frame_loop (its own thread per camera) and schedule_daily_restart (daemon thread) keep the
  synchronous full-budget call; init_cam waits but with the short budget.
  """
  text = SOURCE.read_text()
  assert text.count("self._restart_async(cam_name)") == 2, "source change and live-link change"
  assert text.count("= self._open_ffmpeg(cam_name)") == 1, "only frame_loop waits on the full budget"
  assert "_open_ffmpeg(cam_name, MAIN_LOOP_FRESH_WAIT)" in text, "init_cam must use the short budget"


def test_main_loop_hand_off_never_blocks_the_caller():
  """_restart_async is what the camera loop and process_frame call; the worker publishes instead."""
  with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
    vc, stub, pl, printed = build(Path(td), "cam", ready="now")
    lock = vc.ffmpeg_lock.setdefault("cam", threading.RLock())
    lock.acquire()
    try:
      t0 = time.time(); vc._restart_async("cam", 0); returned = time.time() - t0
      time.sleep(0.3)
      assert returned < 0.2, f"caller blocked {returned:.2f}s"
      assert stub.calls == [], "worker ran while the lock was held"
    finally:
      lock.release()
    end = time.time() + 5
    while time.time() < end and len(stub.calls) < 2: time.sleep(0.05)
    assert roles(stub) == ["writer", "reader"], roles(stub)
    assert isinstance(vc.proc.get("cam"), FakeProc), "worker never published the new reader"


if __name__ == "__main__":
  cases = [(k, v) for k, v in sorted(globals().items()) if k.startswith("test_")]
  failed = 0
  for name, fn in cases:
    try:
      fn(); print(f"PASS  {name}", flush=True)
    except BaseException as e:  # noqa: BLE001 - report and keep going
      failed += 1
      print(f"FAIL  {name}: {type(e).__name__}: {e}", flush=True)
  print(f"---- {len(cases) - failed}/{len(cases)} passed", flush=True)
  sys.exit(1 if failed else 0)
