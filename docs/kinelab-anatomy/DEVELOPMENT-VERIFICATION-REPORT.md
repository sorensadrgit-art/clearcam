# Development verification report

Verified code snapshot `e331635a181055579f12466028770aefb3f68478`; tree `3c4fca35c3ccfc7182358181184f15598a0657f2`. The full repository has no separate Motion production build: [Render's existing configuration](../../render.yaml) publishes committed static HTML/CSS/ES modules. These are local development results, not CI, a target-device run or a clinical claim.

| Command / fixture | Observed result |
| --- | --- |
| `node --unhandled-rejections=strict --test "apps/kinelab-motion/tests/*.test.mjs"` | Node 24.23.0: 855/855; Node 26.12.1: 855/855; no failures, cancellations or skips |
| `node --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json` | Both versions emitted 9,165 bytes, exact frozen SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e` |
| `python -B apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py` | Chrome 158.0.8127.108, 1440 px: 10/10; Edge 158.0.4370.61, 390 px: 10/10. Generated canvas stream and fixture Pose provider, no real camera/SDK. |
| `python -I -B apps/kinelab-motion/tests/test_anatomy_development_serve.py` | 4/4 loopback header/entry controls |
| `python -B tools/kinelab-anatomy-offline/t02-holds/test_check_holds.py` | 3/3 hold tests, zero admitted assets |
| `node --test "tools/kinelab-anatomy-offline/L04-budget/paired-metrics/*.test.mjs"` | 24/24 each Node at predecessor `050ca9ccc9f763c2b09eea047fbea15e2e530109`; authored CLI arm pair worked and early teardown rejected with `WINDOW_ORDER` |
| `node --experimental-vm-modules tools/kinelab-anatomy-offline/L10-release-guard/rollback-witness.mjs --known-good-ref 4480b94da7a7dbcea053188f4d3674e4540b5989` | 18 checks, `PASS_OFFLINE_ONLY`; no deployment or actual session-store activity |
| `node --check` on the changed modules, Python compile, `git diff --check` | Passed in the runtime and teaching checkpoints; protected Motion math/SDK/stock session/settings/NVR paths unchanged |
| Extracted source archive | All 187 files matched the commit blob bytes; normal and marked loopback starts each served HTTP 200 and exact app module bytes |

RED/GREEN examples: missing timing control; stale label reused between budget slots; a valid sub-ms future capture timestamp formerly suppressed the attempt. Each failed before the code fix and passed in the targeted or current suite. The browser fixtures also cover recorded base save across Study or camera loss, late replay, no unsolicited autoload, exact teaching-display values for a generated pose, opt-in timing and singular capture. They do not establish formal same-frame clinical equivalence or real-device performance. See [machine-readable evidence](development-evidence.json) and [qualification plan](FORMAL-QUALIFICATION-PLAN.md).
