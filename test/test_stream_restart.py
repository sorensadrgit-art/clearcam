"""Stream restart tests for clearcam.py -- freshness rule, per-camera lock, wait budgets.

The real methods run here. VideoCapture is extracted from source with ast so that no module-level
side effect fires (no DB, no model download, no HTTP server); only subprocess.Popen, find_ffmpeg
and the stream dir are stubbed. The freshness predicate, the RLock and the budget arithmetic are
the shipped code, so a regression in any of them fails this file. Prints are captured per instance
(a private `print` in the extracted namespace) rather than by redirecting sys.stdout, which is
process-global and unsafe when a case runs restarts on threads.

Coverage: frame_loop is exercised with a virtual clock and a stand-in for the numpy call in its read
path, so the recovery counting (not frame decoding) is tested. Nothing here runs ffmpeg; the real-process
cases live in test_stream_restart_ffmpeg.py.

Run: python test/test_stream_restart.py
"""
import ast
import os
import sys
import unittest
from unittest import TestCase
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from restart_harness import FakeProc, Timeout, add_capture, load_capture, new_capture  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "clearcam.py"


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
    if not is_reader and self.ready == "now": self.write_playlist()
    elif not is_reader and self.ready == "delayed":
      threading.Timer(self.writer_delay, self.write_playlist).start()
    elif not is_reader and self.ready in ("same-tick-size", "same-tick-inode"):
      self.write_playlist(mode=self.ready)
    self.calls.append(proc)
    return proc

  def write_playlist(self, mode="append-rename"):
    """Land the playlist the way ffmpeg does, because the freshness rule watches for those effects.

    -hls_flags append_list keeps the existing entries and adds new ones, so a muxed segment grows
    the file; -hls_flags temp_file writes a temporary file and renames it over the target, so the
    inode changes. "same-tick-size" and "same-tick-inode" keep the timestamp pinned to whatever it
    was, which is what a coarse clock does to a writer that muxes within the same tick: the test
    then has to pass on size or inode alone.
    """
    pl, body = self.playlist, "#EXTM3U\n#EXTINF:2,\ns%d.m4s\n" % len(self.calls)
    before = pl.stat() if pl.exists() else None
    if mode == "same-tick-inode" and before is not None:
      tmp = pl.with_name(pl.name + ".tmp3")          # ffmpeg names it stream.m3u8.tmp3
      tmp.write_text(pl.read_text())
      os.utime(tmp, ns=(before.st_atime_ns, before.st_mtime_ns))
      os.replace(tmp, pl)                            # same bytes, same timestamp, new inode
      return
    with pl.open("a" if mode != "plain" else "w") as fh:
      fh.write(body)
    if mode == "same-tick-size" and before is not None:
      os.utime(pl, ns=(before.st_atime_ns, before.st_mtime_ns))  # growth without a clock signal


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

  VC, ns, printed = load_capture(tmp, subprocess_stub=stub)
  vc = new_capture(VC, cam, "https://example.test/index.m3u8", stream_dir)
  if old_procs:
    vc.proc[cam] = FakeProc(out=b"\0", role="reader")
    vc.hls_proc[cam] = FakeProc(raise_on_wait=raise_on_wait, role="writer")
  return vc, stub, playlist, printed


def roles(stub): return [p.role for p in stub.calls]


class _StopSpinning(BaseException):
  """Not an Exception, so frame_loop's broad handler cannot swallow it. Used to bound a case that
  drives the loop on a virtual clock; it only fires when the loop refuses to make progress."""


class _FakeTime:
  """Virtual clock: `sleep` advances time instantly, so a 15 s grace window costs the case no wall time.

  Because it is instant, the loop under test burns through thousands of iterations per millisecond of
  real time. Past `limit` the case is decided either way, so the budget retires the loop the same way a
  deleted camera directory does - `frame_loop`'s own `while ... .exists()` check ends it. Raising instead
  would print a thread traceback on the passing path too, since the poll only notices the restart
  microseconds later. The `hard_limit` raise is a backstop for a loop that ignores the exit condition."""
  def __init__(self, limit=4000, hard_limit=100000, stop=None):
    self.now, self.sleeps, self.limit = 1000.0, 0, limit
    self.hard_limit, self.stop, self.stopped = hard_limit, stop, False
  def time(self): return self.now
  def retire(self):
    """End the loop under test through its own exit condition (idempotent)."""
    if self.stop is not None and not self.stopped:
      self.stopped = True
      self.stop()

  def sleep(self, seconds):
    self.sleeps += 1
    self.now += (seconds or 0.001)
    if self.sleeps > self.hard_limit:
      raise _StopSpinning(f"frame_loop ignored its exit condition after {self.sleeps} sleeps")
    if self.sleeps > self.limit and not self.stopped:
      self.stopped = True
      if self.stop is not None: self.stop()


class _FakeNumpy:
  """Enough of np for frame_loop's read path; frame contents are not what these cases assert.
  Reshape returns a placeholder object because the case stops before anything inspects a frame."""
  uint8 = object()
  @staticmethod
  def frombuffer(data, dtype):
    class _Reshaped:
      def reshape(self, shape): return list(shape)
    return _Reshaped()


# The repository's CI discovers unittest suites, so these cases are TestCase methods rather than
# plain functions; `python test/test_stream_restart.py` runs them directly either way.
class StreamRestartTests(TestCase):
    def test_stale_same_day_playlist_is_not_accepted(self):
      """The bug this path exists for: an old non-empty playlist is not proof of a live stream."""
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        # Seed at the path build() derives. Deriving a second copy here (as an earlier revision did)
        # lets the case pass by accident: the product would find no playlist at all and still wait.
        vc, stub, pl, printed = build(Path(td), "cam", ready="delayed", writer_delay=1.0)
        pl.parent.mkdir(parents=True, exist_ok=True)
        pl.write_text("#EXTM3U\n#EXTINF:2,\nold.m4s\n")
        old = time.time() - 3600
        os.utime(pl, (old, old))
        t0 = time.time(); vc._open_ffmpeg("cam"); waited = time.time() - t0
        out = printed.getvalue()
        assert waited >= 0.9, f"accepted a stale playlist after only {waited:.2f}s"
        assert roles(stub) == ["writer", "reader"], roles(stub)
        assert "not ready" not in out, out



    def test_first_segment_written_at_restart_instant_is_accepted(self):
      """ext4 can stamp mtime ~1-2ms behind time.time(); a wall-clock-only rule stalls 60s here."""
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now")
        t0 = time.time(); vc._open_ffmpeg("cam"); elapsed = time.time() - t0
        out = printed.getvalue()
        assert elapsed < 3.0, f"waited {elapsed:.1f}s for a segment written immediately"
        assert "not ready" not in out, out



    def test_dead_writer_stops_the_wait_early(self):
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="never", rc=1)
        before = (vc.proc.get("cam"), vc.hls_proc.get("cam"))
        t0 = time.time(); result = vc._open_ffmpeg("cam"); elapsed = time.time() - t0
        out = printed.getvalue()
        assert elapsed < 3.0, f"waited {elapsed:.1f}s on an exited writer"
        assert "HLS writer exited (rc=1)" in out, out
        # An exited writer means the source is unreachable, and -live_start_index -1 would start from
        # the newest segment already in the day's playlist: yesterday's footage decoded as live frames,
        # detections stamped at times the camera never saw. So no reader, and no published pair.
        assert "not starting a reader on a stale playlist" in out, out
        assert roles(stub) == ["writer"], f"a reader was started on a dead source: {roles(stub)}"
        assert result is None, f"expected no pair from a dead writer, got {result}"
        assert (vc.proc.get("cam"), vc.hls_proc.get("cam")) == before, "a dead writer published a pair"



    def test_wait_budget_is_honoured_and_logged(self):
      """The main loop passes a short budget so one dead camera cannot stall every other camera."""
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="never")
        t0 = time.time(); vc._open_ffmpeg("cam", 1); elapsed = time.time() - t0
        out = printed.getvalue()
        assert 0.9 <= elapsed < 4.0, f"budget of 1s took {elapsed:.2f}s"
        assert "no segment muxed within 1s" in out, out
        assert roles(stub) == ["writer", "reader"], "the reader must still start"



    def test_reader_spawn_failure_does_not_orphan_the_writer(self):
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now", reader_raises=True)
        err = None
        try: vc._open_ffmpeg("cam")
        except BaseException as e: err = e  # noqa: BLE001 - the caller must still see this
        assert isinstance(err, FileNotFoundError), err
        writer = [p for p in stub.calls if p.role == "writer"][0]
        assert writer.terminated == 1, "orphaned writer: it would append to the playlist forever"



    def test_old_writer_is_reaped_and_a_stuck_reap_is_reported(self):
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now", old_procs=True,
                                      raise_on_wait=StubSubprocess.TimeoutExpired)
        # Capture the previous writer before the restart: _open_ffmpeg publishes its own pair, so the
        # dict no longer holds this one afterwards.
        old = vc.hls_proc["cam"]
        vc._open_ffmpeg("cam")
        assert old.waits == [5] and old.killed == 1, (old.waits, old.killed)
        assert "still running after 5s" in printed.getvalue(), printed.getvalue()



    def test_restarts_of_one_camera_serialise(self):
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



    def test_another_camera_is_not_queued_behind_a_restart(self):
      # One instance, two cameras. Separate VideoCapture objects each own an ffmpeg_lock dict, so a
      # test built that way cannot observe queueing even if the lock were global -- which is exactly
      # the claim this case has to make.
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        tmp = Path(td)
        slow, s1, pl1, p1 = build(tmp, "slow", ready="now")
        add_capture(slow, "fast", "https://example.test/fast.m3u8",
                    tmp / "data" / "cameras" / "fast" / "streams" / "2026-12-12")
        base = slow._get_new_stream_dir
        slow._get_new_stream_dir = lambda c: (time.sleep(1.0), base(c))[1] if c == "slow" else base(c)
        th = threading.Thread(target=slow._open_ffmpeg, args=("slow", 0)); th.start()
        time.sleep(0.2)
        t0 = time.time(); slow._open_ffmpeg("fast", 0.3); waited = time.time() - t0
        th.join()
        assert waited < 0.9, f"second camera queued {waited:.2f}s behind the first"
        assert isinstance(slow.proc.get("fast"), FakeProc), "the other camera never published"



    def test_main_loop_paths_use_the_hand_off(self):
      """The stall is a call-site property: the camera loop and process_frame must not wait inline.

      frame_loop (its own thread per camera) and schedule_daily_restart (daemon thread) keep the
      synchronous full-budget call; init_cam waits but with the short budget.
      """
      text = SOURCE.read_text()
      tree = ast.parse(text)
      spans = {n.name: (n.lineno, n.end_lineno) for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
      lo, hi = spans["_open_ffmpeg"]
      # The publish belongs inside the lock. Any caller that re-assigns the returned pair writes it a
      # second time after the lock is free, which is how a killed worker's dead handles came back to
      # life over a newer restart. The only assignment allowed is _open_ffmpeg's own.
      outside = []
      for n in ast.walk(tree):
        if not isinstance(n, ast.Assign):
          continue
        if isinstance(n.value, ast.Call) and getattr(n.value.func, "attr", None) == "_open_ffmpeg":
          outside.append(n.lineno)  # a caller re-publishing the returned pair
        for target in n.targets:    # a bare write to the published dicts
          if isinstance(target, ast.Subscript) and getattr(target.value, "attr", None) in ("hls_proc", "proc"):
            if not lo <= n.lineno <= hi:
              outside.append(n.lineno)
      assert not outside, (f"pairs are published outside _open_ffmpeg at lines {sorted(set(outside))}; "
                           "the in-lock publish is the contract")
      assert text.count("self._restart_async(cam_name)") == 2, "source change and live-link change"
      assert "def init_cam(self, cam_name, src, fresh_wait=MAIN_LOOP_FRESH_WAIT):" in text, \
          "init_cam's main-thread segment budget was changed away from MAIN_LOOP_FRESH_WAIT"
      assert "RUNTIME_ADD_FRESH_WAIT" in text, "a runtime camera add lost its short budget"



    def test_main_loop_hand_off_never_blocks_the_caller(self):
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



    def test_nothing_bypasses_the_locked_wrapper(self):
      """Only _open_ffmpeg may call _restart_stream; every other entry point would skip the per-camera lock."""
      tree = ast.parse(SOURCE.read_text())
      spans = {n.name: (n.lineno, n.end_lineno) for n in ast.walk(tree) if isinstance(n, ast.FunctionDef)}
      lo, hi = spans["_open_ffmpeg"]
      outside = [n.lineno for n in ast.walk(tree)
                 if isinstance(n, ast.Call) and getattr(n.func, "attr", None) == "_restart_stream"
                 and not lo <= n.lineno <= hi]
      assert not outside, f"_restart_stream called directly outside the lock at lines {outside}"



    def test_a_segment_muxed_within_the_same_clock_tick_is_still_accepted(self):
      """A writer that muxes inside the mtime tick must not cost the whole wait budget.

      st_mtime comes from a coarse clock (a few ms on ext4, worse on FAT/NFS), so a first segment
      landing in the same tick as the anchor read leaves a timestamp that never differs from it. The
      playlist still grows under append_list, and that alone has to be enough proof of a live writer.
      """
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now")
        vc._open_ffmpeg("cam")
        before = pl.stat()
        stub.ready = "same-tick-size"
        t0 = time.time(); vc._open_ffmpeg("cam"); elapsed = time.time() - t0
        after = pl.stat()
        assert after.st_mtime_ns == before.st_mtime_ns, "the stub lost its clock-tick premise"
        assert after.st_size > before.st_size, "the stub did not grow the playlist"
        assert elapsed < 3.0, f"waited {elapsed:.1f}s on a playlist that grew but kept its timestamp"
        assert "not ready" not in printed.getvalue(), printed.getvalue()

    def test_a_renamed_playlist_is_accepted_without_a_clock_or_size_signal(self):
      """-hls_flags temp_file renames a fresh file over the target: same bytes, same timestamp, new inode."""
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now")
        vc._open_ffmpeg("cam")
        before = pl.stat()
        stub.ready = "same-tick-inode"
        t0 = time.time(); vc._open_ffmpeg("cam"); elapsed = time.time() - t0
        after = pl.stat()
        assert (after.st_mtime_ns, after.st_size) == (before.st_mtime_ns, before.st_size), \
            "the stub lost its same-tick premise"
        assert after.st_ino != before.st_ino, "the stub did not replace the file"
        assert elapsed < 3.0, f"waited {elapsed:.1f}s on a playlist that was replaced in place"
        assert "not ready" not in printed.getvalue(), printed.getvalue()

    def test_a_playlist_that_changed_in_no_way_is_not_accepted(self):
      """The property the extra change signals must not cost: a leftover playlist with no writer behind it."""
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now")
        vc._open_ffmpeg("cam")
        before = pl.stat()
        stub.ready = "never"  # the new writer never muxes anything; the file is exactly as left
        t0 = time.time(); vc._open_ffmpeg("cam", 2); elapsed = time.time() - t0
        after = pl.stat()
        assert (after.st_mtime_ns, after.st_size, after.st_ino) == \
            (before.st_mtime_ns, before.st_size, before.st_ino), "something wrote the playlist"
        assert elapsed >= 2.0, f"accepted a playlist nobody touched after {elapsed:.2f}s"
        assert "not ready" in printed.getvalue(), "the timeout was not reported"

    def test_the_restart_publishes_before_it_releases_the_lock(self):
      """A slow caller must not be able to hide a live pair from the next restart.

      _open_ffmpeg returns the pair and every call site assigns it, but if that assignment is what makes
      the pair visible, the next queued restart can enter while the dicts are still empty: it kills
      nothing, and the previous writer appends to the day's playlist forever. So the publish happens
      inside the lock, and the caller's assignment is a redundant write of the same objects.
      """
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        vc, stub, pl, printed = build(Path(td), "cam", ready="now")
        hls, proc = vc._open_ffmpeg("cam")
        assert roles(stub) == ["writer", "reader"], roles(stub)
        assert vc.hls_proc.get("cam") is hls and vc.proc.get("cam") is proc, \
            "the pair is not published by the time the lock is free"
        del stub.calls[:]
        vc._open_ffmpeg("cam")
        assert hls.killed == 1 and proc.killed == 1, (hls.killed, proc.killed)
        assert hls.waits == [5], f"the reap was not bounded and logged: {hls.waits}"

    def fake_clock(self, ns, camera_dir, limit=4000):
      """Patch the exec'd namespace's `time` and `np`, and return (clock, restore).

      The clock advances on every sleep, so frame_loop's 15 s grace window and 0.5 s read retries
      cost the suite no wall time. When the budget runs out it retires the loop through the loop's
      own exit condition (the camera directory disappearing) rather than raising, so a case that
      timed out still ends without printing a thread traceback; `retire()` is idempotent.
      """
      def retire():
        try: camera_dir.rmdir()
        except OSError: pass          # already gone: the case ended, this is the fast path

      clock = _FakeTime(limit=limit, stop=retire)
      real_time, real_np = ns["time"], ns["np"]
      ns["time"], ns["np"] = clock, _FakeNumpy
      return clock, lambda: ns.update(time=real_time, np=real_np)

    def capture_without_a_reader(self, tmp, cam="cam"):
      """Builds a camera whose stream has no published processes at all.

      This is the state every frame_loop recovery case starts from: `_open_ffmpeg` publishes nothing when
      the writer exits before muxing a first segment, so both dicts are empty for the camera. The directory
      is created because `frame_loop` only runs while it exists - retiring it is how the driven thread is
      ended. Returns (vc, stubs, playlist, printed, camera_dir) so a case can vary the state further.
      """
      root = Path(tmp)
      camera_dir = root / "cameras" / cam
      camera_dir.mkdir(parents=True)
      vc, stub, pl, printed = build(root, cam, ready="never")
      vc.proc.pop(cam, None)
      vc.hls_proc.pop(cam, None)
      return vc, stub, pl, printed, camera_dir

    def drive_frame_loop(self, tmp, vc, wait_for_restart=True, limit=4000):
      """Run the shipped frame_loop on a virtual clock with no reader published, and report what it did.

      The clock makes frame_loop's 15 s grace window and 0.5 s read retries free, so the recovery
      counter reaches its restart in milliseconds of real time. `restarts` records every
      _open_ffmpeg hand-off the loop attempted.
      """
      camera_dir = tmp / "cameras" / "cam"
      ns = type(vc).frame_loop.__globals__        # the exec'd namespace the methods share
      clock, restore = self.fake_clock(ns, camera_dir, limit=limit)
      restarts = []
      vc._open_ffmpeg = lambda cam_name, fresh_wait=None: restarts.append(cam_name)
      thread = threading.Thread(target=vc.frame_loop, args=("cam",), daemon=True)
      thread.start()
      try:
        deadline = time.time() + 20               # wall clock for the case itself
        while time.time() < deadline and thread.is_alive():
          if wait_for_restart and restarts: break
          time.sleep(0.02)
      finally:
        clock.retire()                            # idempotent: the budget may have retired it already
        thread.join(5)
        restore()
      return restarts, clock, thread

    def test_a_camera_that_never_published_a_reader_still_recovers(self):
      """A dead writer at init must not turn into a permanent 'Waiting for frames' spin.

      _open_ffmpeg publishes nothing when the writer exits before muxing, which is the correct
      outcome (there is no stream to read). The consequence lives here: frame_loop is the only path
      that re-opens a camera later, so it has to treat a missing reader as a failed read and let
      fail_count reach its restart. Indexing self.proc[cam] instead raises KeyError, the handler at
      the bottom of the loop logs and sleeps, and the counter never advances - a camera that was
      unreachable at startup stays dark after its source comes back, until the whole service is
      restarted. Reported on PR #92 review.
      """
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        tmp = Path(td)
        vc, stub, pl, printed, _dir = self.capture_without_a_reader(tmp)
        restarts, clock, thread = self.drive_frame_loop(tmp, vc)
        self.assertFalse(thread.is_alive(), "frame_loop kept running after the camera directory went away")
        # The virtual clock makes each recovery cycle nearly free, so the loop can restart more than
        # once before the case notices; what matters is that it restarted at all, with no reader present.
        self.assertTrue(restarts,
                        f"frame_loop never restarted a camera with no published reader; "
                        f"{clock.sleeps} sleeps, log: {printed.getvalue()[-300:]}")
        self.assertEqual(set(restarts), {"cam"}, restarts)
        self.assertNotIn("Waiting for frames", printed.getvalue(),
                         "a missing reader was handled as an exception instead of a failed read")

    def test_a_vod_camera_without_a_reader_leaves_its_writer_alone(self):
      """The recovery fallback is for live sources; a VOD camera has no reader by design.

      _open_ffmpeg never spawns a raw-video reader for a file source (its frames are taken by
      process_frame_vod from self.cap in the main loop), yet start() launches frame_loop for every
      camera - the `todo non vod only` marker at the spawn site. Without the VOD guard the absent
      reader looks like a dead live stream and recovery terminates a healthy HLS writer roughly
      every 36 s, replaying the file from the top. Reported on PR #92 review as a defect introduced
      by the live-source recovery fix; this case pins the boundary between the two.
      """
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        tmp = Path(td)
        vc, stub, pl, printed, _dir = self.capture_without_a_reader(tmp)
        vc.vod["cam"] = True
        restarts, clock, thread = self.drive_frame_loop(tmp, vc, wait_for_restart=False, limit=1500)
        self.assertFalse(thread.is_alive(), "frame_loop did not exit when the camera directory went away")
        self.assertEqual(restarts, [],
                         f"a VOD camera restarted its writer {len(restarts)} times in {clock.sleeps} "
                         f"iterations: {printed.getvalue()[-300:]}")

    def test_a_restart_already_in_flight_makes_frame_loop_stand_down(self):
      """A restart holding the camera lock must not be queued on - or doubled - by frame_loop.

      The restart paths queue on `ffmpeg_lock[cam]`, but frame_loop cannot: blocking there would
      park the frame reader up to 60 s and then restart a stream the in-flight restart already
      fixed. So it takes the lock non-blocking and stands down, and the same loop has to recover
      afterwards rather than stay stood down forever. Converted from the scratch verification's
      R11 check on PR #92.
      """
      with tempfile.TemporaryDirectory(prefix="clearcam-restart-") as td:
        tmp = Path(td)
        vc, stub, pl, printed, camera_dir = self.capture_without_a_reader(tmp)
        ns = type(vc).frame_loop.__globals__
        clock, restore = self.fake_clock(ns, camera_dir, limit=20000)
        restarts = []
        vc._open_ffmpeg = lambda cam_name, fresh_wait=None: restarts.append(cam_name)

        held, release = threading.Event(), threading.Event()

        def hold_the_lock():
          lock = vc.ffmpeg_lock.setdefault("cam", threading.RLock())
          lock.acquire()                       # a *different* thread: RLock is re-entrant per owner
          held.set()
          release.wait(20)
          lock.release()

        holder = threading.Thread(target=hold_the_lock, daemon=True)
        holder.start()
        self.assertTrue(held.wait(5), "the lock holder never acquired")
        loop = threading.Thread(target=vc.frame_loop, args=("cam",), daemon=True)
        loop.start()
        try:
          deadline = time.time() + 20
          while time.time() < deadline and "standing down" not in printed.getvalue():
            time.sleep(0.02)
          self.assertIn("standing down", printed.getvalue(),
                        f"frame_loop did not stand down while the camera lock was held; "
                        f"{clock.sleeps} sleeps, log: {printed.getvalue()[-300:]}")
          self.assertEqual(restarts, [],
                           "frame_loop restarted a stream whose restart was already in flight")
          self.assertTrue(loop.is_alive(), "standing down killed the frame loop instead of skipping a beat")

          release.set()
          holder.join(10)
          self.assertFalse(holder.is_alive(), "the lock holder did not release")
          deadline = time.time() + 20
          while time.time() < deadline and not restarts:
            time.sleep(0.02)
          self.assertTrue(restarts,
                          f"after the lock was freed frame_loop never restarted; "
                          f"{clock.sleeps} sleeps, log: {printed.getvalue()[-300:]}")
        finally:
          release.set()
          clock.retire()
          loop.join(5)
          restore()
        self.assertFalse(loop.is_alive(), "frame_loop kept running after the camera directory went away")




if __name__ == "__main__":
    unittest.main(verbosity=2)
