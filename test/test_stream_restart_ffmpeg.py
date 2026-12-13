"""Same-day stream restart behaviour with real ffmpeg processes over a synthetic source.

The stubbed suite (test_stream_restart.py) proves the control flow. This one proves the flags the
code actually passes to ffmpeg produce what the freshness rule assumes: a writer that muxes
segments into the day's playlist, a playlist whose entries resolve, and an old writer that really
dies when a restart reaps it.

Disposable by construction: the input is an ffmpeg lavfi testsrc pushed through a fifo in a temp
directory. No camera, no network, no NVR instance, and nothing is written under data/. Skips
(cleanly, for CI) when no usable ffmpeg binary is available.

Run: python test/test_stream_restart_ffmpeg.py
"""
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import SkipTest, TestCase

sys.path.insert(0, str(Path(__file__).resolve().parent))
from restart_harness import load_capture, new_capture  # noqa: E402

CAM = "synthetic"
GRACE = 10.0           # how long a superseded writer gets to die after kill()
LOG = []               # every print() the tested code emits, routed per class


def find_binary():
  """A usable ffmpeg, preferring the one clearcam bundles on this host."""
  for candidate in (Path(__file__).resolve().parents[1] / "bin" / "ffmpeg", shutil.which("ffmpeg")):
    if candidate and Path(candidate).exists():
      try:
        out = subprocess.run([str(candidate), "-hide_banner", "-encoders"],
                             capture_output=True, text=True, timeout=30).stdout
      except (OSError, subprocess.TimeoutExpired):
        continue
      for codec in ("libx264", "mpeg4"):
        if codec in out:
          return str(candidate), codec
  return None, None


class RecordingSubprocess:
  """Delegates to the real subprocess and records spawn order, so overlap can be measured.

  Without this, a real-process test cannot tell whether two writers were ever alive at the same
  time — the whole point of the per-camera lock.
  """
  def __init__(self, procs):
    self.procs = procs
    self.PIPE, self.DEVNULL, self.TimeoutExpired = subprocess.PIPE, subprocess.DEVNULL, subprocess.TimeoutExpired
  def Popen(self, args, **kwargs):
    # Sampled BEFORE the spawn: "was an earlier writer still alive when this one started" is only
    # answerable at this instant. Checking poll() after the test asserted everything exited is
    # vacuously true, which is how the first version of this case passed without measuring overlap.
    alive_before = [e["proc"].pid for e in self.procs if e["role"] == "writer" and e["proc"].poll() is None]
    proc = subprocess.Popen(args, **kwargs)
    writer = kwargs.get("stdout") is subprocess.DEVNULL
    self.procs.append({"proc": proc, "role": "writer" if writer else "reader",
                       "spawned": time.time(), "args": args, "alive_before": alive_before})
    return proc


def drain(pipe):
  """Keep the reader's rawvideo pipe from filling up; clearcam's frame loop is the consumer in production."""
  try:
    while pipe.read(1 << 16):
      pass
  except (OSError, ValueError):
    pass


def playlist_state(stream_dir):
  path = Path(stream_dir) / "stream.m3u8"
  if not path.exists():
    return None, [], []
  text = path.read_text()
  uris = [line.strip() for line in text.splitlines() if line.strip() and not line.startswith("#")]
  extinf = [line for line in text.splitlines() if line.startswith("#EXTINF")]
  return text, uris, extinf


def check_integrity(stream_dir, label):
  """A valid playlist: paired EXTINF/URI entries, no garbage lines, every entry resolvable."""
  text, uris, extinf = playlist_state(stream_dir)
  assert text is not None, f"{label}: stream.m3u8 missing"
  assert uris, f"{label}: playlist has no segments\n{text}"
  assert len(uris) == len(extinf), f"{label}: {len(extinf)} EXTINF lines but {len(uris)} URIs"
  for line in text.splitlines():
    s = line.strip()
    if s and not s.startswith("#") and not s.endswith((".m4s", ".mp4")):
      raise AssertionError(f"{label}: unrecognised playlist line {line!r}")
  missing = [u for u in uris if not (Path(stream_dir) / u).exists()]
  assert not missing, f"{label}: playlist references absent segments: {missing[:5]}"
  assert (Path(stream_dir) / "init.mp4").exists(), f"{label}: init.mp4 missing (fmp4 init segment)"
  return uris


def with_feeder(ffmpeg, codec, fifo_path, fn):
  """Run fn() against a synthetic source that stays online across restarts, the way a camera does.

  One encoder plus a re-arming pump, rather than `ffmpeg > fifo`: when a restart kills a writer, the
  process writing the fifo gets EPIPE and dies, and the next writer then opens a fifo whose writer
  is mid-startup and probes a torn mpegts header. That failure belongs to the harness, not to the
  code under test. The pump instead waits for a reader, pushes until the pipe breaks, and waits
  again. -re paces the encoder at realtime so segments land on the same ~2 s cadence as a live feed.
  """
  source = subprocess.Popen([ffmpeg, "-hide_banner", "-loglevel", "error", "-re",
                             "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15",
                             "-t", "600", "-c:v", codec,
                             *(["-preset", "ultrafast"] if codec == "libx264" else []),
                             "-g", "30", "-f", "mpegts", "-"],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
  stop = threading.Event()
  pipe = source.stdout
  assert pipe is not None, "the synthetic source needs a readable stdout"

  def pump():
    fd = None
    while not stop.is_set():
      try:
        if fd is None:
          fd = os.open(str(fifo_path), os.O_WRONLY | os.O_NONBLOCK)  # ENXIO until a reader opens
        chunk = pipe.read(8192)
        if not chunk:
          break
        offset = 0
        while offset < len(chunk) and not stop.is_set():
          try:
            offset += os.write(fd, chunk[offset:])
          except BlockingIOError:
            time.sleep(0.01)  # fifo full: the reader is the throttle
      except OSError:
        if fd is not None:
          try:
            os.close(fd)
          except OSError:
            pass
        fd = None  # EPIPE (reader died) or ENXIO (none yet): re-arm and keep the source alive
        time.sleep(0.05)
    if fd is not None:
      try:
        os.close(fd)
      except OSError:
        pass

  thread = threading.Thread(target=pump, daemon=True)
  thread.start()
  try:
    return fn()
  finally:
    stop.set()
    source.terminate()
    try:
      source.wait(timeout=5)
    except subprocess.TimeoutExpired:
      source.kill()
      source.wait(timeout=5)
    thread.join(timeout=5)
    try:
      pipe.close()  # joining first: the pump is the only other reader of this fd
    except (OSError, ValueError):
      pass  # closing an already-closed pipe is the goal, not a failure


def retire(entry):
  """Terminate a tracked writer, then close the pipes its reader was holding.

  _open_ffmpeg hands back a reader whose stdout the frame drain consumes, and nothing closes that
  pipe when the process dies, so each case leaked a BufferedReader and the CI log carried a
  ResourceWarning per case. Cleaning up is the suite's job, not the product's."""
  proc = entry["proc"]
  proc.terminate()
  try:
    proc.wait(timeout=5)
  except subprocess.TimeoutExpired:
    proc.kill()
    proc.wait(timeout=5)
  for stream in (getattr(proc, "stdout", None), getattr(proc, "stderr", None)):
    if stream is not None:
      try:
        stream.close()
      except OSError:
        pass


def run_case(tmp, ffmpeg, codec, body):
  """Shared scaffolding: a recorded capture over a synthetic source, reaped even when body() fails.

  Builds the temp layout, the fifo and the recorded VideoCapture, then runs
  body(vc, stream_dir, fifo, procs) inside the feeder. The teardown used to sit after with_feeder, so
  the first failing assertion in any case leaked its ffmpeg children into the runner's process table.
  """
  procs = []
  stream_dir = tmp / CAM / "streams" / "today"
  stream_dir.mkdir(parents=True)
  fifo = tmp / "src.h264"
  os.mkfifo(fifo)
  VC, ns, _ = load_capture(tmp, subprocess_stub=RecordingSubprocess(procs), ffmpeg=ffmpeg,
                            printer=lambda *a, **k: LOG.append(" ".join(str(x) for x in a)))
  vc = new_capture(VC, CAM, str(fifo), stream_dir)
  try:
    with_feeder(ffmpeg, codec, fifo, lambda: body(vc, stream_dir, fifo, procs))
  finally:
    for entry in procs:
      retire(entry)


def case_muxes_real_segments_into_the_days_playlist(tmp, ffmpeg, codec):
  """The freshness rule waits for a segment; that only means something if ffmpeg really muxes one."""

  def body(vc, stream_dir, fifo, procs):
    started = time.time()
    # No assignment here: _open_ffmpeg publishes the pair under the camera lock before returning, and
    # that is the behaviour under test. The dicts are the only place a later restart looks for procs.
    vc._open_ffmpeg(CAM, 30)
    hls, proc = vc.hls_proc[CAM], vc.proc[CAM]
    threading.Thread(target=drain, args=(proc.stdout,), daemon=True).start()
    elapsed = time.time() - started
    assert not any("not ready" in line for line in LOG), f"writer muxed nothing: {LOG}"
    assert elapsed < 30, f"restart took {elapsed:.1f}s, the freshness rule never saw a segment"
    uris = check_integrity(stream_dir, "first restart")
    assert len(uris) >= 1, f"no segments after restart: {uris}"
    assert hls.poll() is None and proc.poll() is None, "published pair died immediately"

  run_case(tmp, ffmpeg, codec, body)


def case_waits_for_this_runs_segment(tmp, ffmpeg, codec):
  """A restart must not trust the day's existing playlist; it must see its own writer mux."""

  def body(vc, stream_dir, fifo, procs):
    vc._open_ffmpeg(CAM, 30)
    hls = vc.hls_proc[CAM]
    threading.Thread(target=drain, args=(vc.proc[CAM].stdout,), daemon=True).start()
    first = check_integrity(stream_dir, "before the second restart")
    anchor = (stream_dir / "stream.m3u8").stat()
    start_time = vc.start_time[CAM]
    del LOG[:]

    started = time.time()
    vc._open_ffmpeg(CAM, 30)
    hls2, proc2 = vc.hls_proc[CAM], vc.proc[CAM]
    threading.Thread(target=drain, args=(proc2.stdout,), daemon=True).start()
    elapsed = time.time() - started

    assert not any("not ready" in line for line in LOG), f"second restart reported: {LOG}"
    assert elapsed < 30, f"second restart waited {elapsed:.1f}s"
    second = check_integrity(stream_dir, "after the second restart")
    after = (stream_dir / "stream.m3u8").stat()
    # Proof is content, not timestamp. On a coarse clock a real update may legitimately leave
    # st_mtime_ns alone -- that is why the anchor accepts size and inode too -- so asserting on the
    # timestamp here would fail the suite for a valid restart.
    assert (after.st_size != anchor.st_size or after.st_ino != anchor.st_ino
            or after.st_mtime_ns != anchor.st_mtime_ns), \
        "the playlist changed in no way: the freshness anchor could not have held"
    assert len(second) > len(first), f"this run's writer appended nothing: {len(first)} -> {len(second)}"
    assert hls.poll() is not None, "the superseded HLS writer is still alive: two appenders on one playlist"
    assert vc.hls_proc[CAM] is hls2 and vc.proc[CAM] is proc2, "the published pair is not the newest one"
    assert vc.start_time[CAM] == start_time, "restart reset start_time; clip offsets derive from it"

  run_case(tmp, ffmpeg, codec, body)


def case_leaves_exactly_one_live_writer_pair(tmp, ffmpeg, codec):
  """Regression for the concurrency concern: overlapping restarts must not stack up ffmpeg pairs.

  Threads race on one camera; the per-camera lock serialises them, so every writer but the last is
  reaped. Overlap is sampled at spawn time -- the only instant the answer exists -- and the end state
  must show exactly one live writer and one live reader.
  """
  errors = []

  def body(vc, stream_dir, fifo, procs):
    def worker():
      try:
        vc._open_ffmpeg(CAM, 30)  # publishes under the lock; nothing re-assigns it here
        threading.Thread(target=drain, args=(vc.proc[CAM].stdout,), daemon=True).start()
      except Exception as e:  # noqa: BLE001 - a thread failure must fail the case, not vanish
        errors.append(repr(e))

    threads = [threading.Thread(target=worker) for _ in range(3)]
    for t in threads:
      t.start()
    for t in threads:
      t.join(timeout=120)
      assert not t.is_alive(), "a concurrent restart never finished; the lock is a trap"
    assert not errors, f"restarts raised: {errors}"

    writers = [e for e in procs if e["role"] == "writer"]
    readers = [e for e in procs if e["role"] == "reader"]
    assert len(writers) == 3, f"expected one writer per restart, saw {len(writers)}"
    # The serialising lock means a writer must never spawn while an earlier one still runs. Checking
    # poll() after the assertions below would be vacuous: by then every superseded writer is reaped.
    overlapping = [(e["proc"].pid, e["alive_before"]) for e in writers if e["alive_before"]]
    assert not overlapping, f"writers spawned while an earlier writer was alive: {overlapping}"

    deadline = time.time() + GRACE
    while time.time() < deadline:
      if all(e["proc"].poll() is not None for e in writers[:-1]):
        break
      time.sleep(0.2)
    still_alive = [e["proc"].pid for e in writers[:-1] if e["proc"].poll() is None]
    assert not still_alive, (f"{len(still_alive)} superseded HLS writer(s) still appending "
                             f"({still_alive}); the playlist now has concurrent appenders")
    assert writers[-1]["proc"].poll() is None, "the surviving writer died"

    # The reader half matters just as much: a leaked rawvideo reader keeps the fifo open and keeps
    # delivering frames nobody owns, which a writer-only check passed straight through.
    assert len(readers) == 3, f"expected one reader per restart, saw {len(readers)}"
    leaked = [e["proc"].pid for e in readers[:-1] if e["proc"].poll() is None]
    assert not leaked, f"{len(leaked)} superseded reader(s) still running: {leaked}"
    assert readers[-1]["proc"].poll() is None, "the newest reader died"
    assert vc.proc[CAM] is readers[-1]["proc"], "the published reader is not the newest one"
    check_integrity(stream_dir, "after concurrent restarts")

  run_case(tmp, ffmpeg, codec, body)


CASES = [case_muxes_real_segments_into_the_days_playlist,
         case_waits_for_this_runs_segment,
         case_leaves_exactly_one_live_writer_pair]


class FfmpegHlsRestartTests(TestCase):
  """The synthetic HLS cases as a discoverable unittest suite.

  The three cases above are plain functions because they take the resolved toolchain; this class is
  what CI and `unittest discover` run. setUpClass resolves ffmpeg and its codec once, and skips the
  whole class when the binary is absent, so a runner without ffmpeg reports skipped rather than
  failed -- these cases prove semantics a stub cannot, but they are not worth breaking a build over.
  """

  @classmethod
  def setUpClass(cls):
    ffmpeg, codec = find_binary()
    if not ffmpeg:
      raise SkipTest("no usable ffmpeg (needs lavfi + an h264/mpeg4 encoder) for the real-process cases")
    cls.ffmpeg, cls.codec = ffmpeg, codec
    print(f"[ffmpeg-hls] binary={ffmpeg} codec={codec}")

  def setUp(self):
    del LOG[:]
    holder = tempfile.TemporaryDirectory(prefix="clearcam-ffmpeg-")
    self.addCleanup(holder.cleanup)
    self.tmp = Path(holder.name)
    if str(self.tmp.resolve()) == str(Path("/").resolve()):
      raise SkipTest("refusing to run against the filesystem root")

  def test_a_restart_muxes_real_segments_into_the_days_playlist(self):
    case_muxes_real_segments_into_the_days_playlist(self.tmp, self.ffmpeg, self.codec)

  def test_same_day_restart_waits_for_this_runs_segment(self):
    case_waits_for_this_runs_segment(self.tmp, self.ffmpeg, self.codec)

  def test_concurrent_restarts_leave_exactly_one_live_writer_pair(self):
    case_leaves_exactly_one_live_writer_pair(self.tmp, self.ffmpeg, self.codec)


if __name__ == "__main__":
  unittest.main(verbosity=2)
