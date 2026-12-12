"""Shared Chromium launch policy for the browser suites.

The suites assert on rendering, ownership and lifecycle behaviour, never on the
browser sandbox. The sandbox is an environment property, so it is read from the
environment instead of being hardcoded:

- `KINELAB_CHROMIUM_SANDBOX` - "1" (default) enables the Chromium sandbox.
  Use the default everywhere the sandbox is available.
- set it to "0" only on a host that cannot provide the sandbox (for example a
  CI container running as root without CAP_SYS_ADMIN), and set
  `KINELAB_CHROMIUM_NO_SANDBOX=1` to pass --no-sandbox.

Disabling the sandbox does not weaken any assertion in the suites; it only
changes how the browser process is started.
"""

import os


def chromium_sandbox_enabled() -> bool:
    return os.environ.get("KINELAB_CHROMIUM_SANDBOX", "1") not in ("0", "false", "False")


def chromium_launch_args(extra=()):
    args = list(extra)
    if os.environ.get("KINELAB_CHROMIUM_NO_SANDBOX") in ("1", "true", "True"):
        args.append("--no-sandbox")
    return args
