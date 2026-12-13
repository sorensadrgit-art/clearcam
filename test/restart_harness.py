"""Shared harness for the stream restart tests. Not a test file itself.

Both test_stream_restart.py (stubbed processes) and test_stream_restart_ffmpeg.py (real ffmpeg over
a synthetic source) need the shipped VideoCapture methods without importing clearcam.py, because
that module's top level opens the camera database, loads models and binds an HTTP server. The class
is therefore extracted from source with ast and exec'd into a controlled namespace.

Nothing here starts the NVR, touches a real camera, or writes outside a caller-supplied temp dir.
"""
import ast
import builtins
import io
import os
import subprocess
import threading
import time
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "clearcam.py"

# Names the class body references but a restart path must never reach. If one shows up in a trace,
# a dependency was added silently: fail loudly here rather than hide it behind a permissive stub.
GUARDED_NAMES = ("np", "cv2", "Tensor", "datetime", "database", "global_settings")


class Timeout(Exception):
  """Stands in for subprocess.TimeoutExpired in the stubbed suite."""


class FakeProc:
  """A process handle whose exit code, kill/terminate counts and wait behaviour the test chooses."""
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
    # A successful wait reaps the process, so poll() must stop reporting it alive. Without this a
    # restart test could assert "the old writer exited" against a fake that was still running.
    if self._rc is None: self._rc = 0
    return self._rc


class _Guarded:
  """Raises if a tested path starts depending on a module the harness leaves out."""
  def __init__(self, name): self._name = name
  def __getattr__(self, k):
    raise AssertionError(f"restart path reached {self._name}.{k}; the harness namespace needs it")
  def __call__(self, *a, **k):
    raise AssertionError(f"restart path called {self._name}; the harness namespace needs it")



def add_capture(vc, cam, src, stream_dir, width=640, height=480):
  """Register a second camera on an existing instance.

  Two cameras only contend for anything if they share one VideoCapture: separate instances each get
  their own ffmpeg_lock dict, so a cross-camera test built that way can never observe queueing.
  _get_new_stream_dir is wrapped in a resolver so each camera keeps its own playlist directory.
  """
  if not hasattr(vc, "_stream_dirs"):
    dirs = {}
    base = vc._get_new_stream_dir
    vc._get_new_stream_dir = lambda cam_name, _d=dirs, _b=base: _d[cam_name] if cam_name in _d else _b(cam_name)
    vc._stream_dirs = dirs
  vc._stream_dirs[cam] = stream_dir
  for attr in CAPTURE_ATTRS:
    if attr == "ffmpeg_lock":
      vc.ffmpeg_lock.setdefault(cam, threading.RLock())
    else:
      vc.__dict__[attr].setdefault(cam, None)
  vc.src[cam], vc.vod[cam], vc.start_time[cam] = src, False, None
  vc.width[cam], vc.height[cam], vc.frame_num[cam] = width, height, 0
  return vc

def load_capture(tmp, subprocess_stub=None, ffmpeg="ffmpeg", printer=None):
  """(VideoCapture, namespace, captured_print_buffer) with BASE_DIR pointed at a temp directory.

  The printer goes in through the exec'd builtins rather than contextlib.redirect_stdout: restarts
  run on other threads, redirect_stdout is process-global, and it would steal or lose output from
  unrelated threads while they run.
  """
  printed = io.StringIO()
  bi = dict(vars(builtins))
  bi["print"] = printer or (lambda *a, **k: printed.write(" ".join(str(x) for x in a) + "\n"))

  tree = ast.parse(SOURCE.read_text())
  node = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "VideoCapture")
  ns = {"__builtins__": bi, "subprocess": subprocess_stub or subprocess, "time": time,
        "threading": threading, "Path": Path, "os": os, "BASE_DIR": tmp,
        "find_ffmpeg": lambda: ffmpeg}
  for n in tree.body:  # module constants the class body evaluates as default arguments
    if (isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name)
        and isinstance(n.value, ast.Constant)):
      ns.setdefault(n.targets[0].id, n.value.value)
  for name in GUARDED_NAMES:
    ns[name] = _Guarded(name)
  exec(compile(ast.Module(body=[node], type_ignores=[]), str(SOURCE), "exec"), ns)
  return ns["VideoCapture"], ns, printed


# Only what the restart paths touch; __init__ also opens the camera and a database session.
CAPTURE_ATTRS = ("proc", "hls_proc", "src", "vod", "start_time", "width", "height", "frame_num",
                 "raw_frame", "ffmpeg_lock")


def new_capture(VC, cam, src, stream_dir, width=640, height=480):
  """A VideoCapture holding only the per-camera dicts that __init__ would have created."""
  vc = VC.__new__(VC)
  for attr in CAPTURE_ATTRS:
    setattr(vc, attr, {})
  vc.src[cam], vc.vod[cam], vc.start_time[cam] = src, False, None
  vc.width[cam], vc.height[cam], vc.frame_num[cam] = width, height, 0
  vc._get_new_stream_dir = lambda cam_name: stream_dir
  return vc
