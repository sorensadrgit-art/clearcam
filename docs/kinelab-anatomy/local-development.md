# KineLab Anatomy: local development preview

This development candidate builds on [PR #18](https://github.com/sorensadrgit-art/clearcam/pull/18), merge `d2b17e11a7299322a8c18045f078afc431833280`. It is not the production Anatomy MVP. The normal entry does not enable the preview, and no additional Anatomy assets or SDK resources are admitted.

## Preview entry

From the repository root, use a free port. This example uses `4186`:

```sh
python3 -I -B apps/kinelab-motion/serve.py 4186 --host 127.0.0.1 --anatomy-dev
```

The special entry is `http://127.0.0.1:4186/`. The server requires the literal address, refuses a different Host header, and marks only the HTML entry. Query strings, fragments and saved settings cannot opt the normal entry into this preview. Do not expose it through a proxy, tunnel or production host.

- **Live reference:** All Anatomy drawing starts off. **Show body reference** enables a procedural limb and torso guide only while Motion is already running. Separate checkboxes show illustrative shoulder, hip, thigh and trunk groups and mirror Motion's joint readings in the current convention. The group marks are not true muscle geometry or attachment landmarks and do not indicate activation, force or injury. Changed or lost readings clear rather than leave stale labels on screen. Start/Stop remain manual. No live head or hand meshes are supplied.
- **Study:** **Open Study** works without a camera. Entering from live Motion releases the camera; a pending permission request must settle first. Returning does not restart capture. Across a Study visit or an unexpected camera disconnect, existing recordings still save, but a late save will not open replay or repaint the live stage. Use **Sessions** to select a saved recording yourself. The atlas and four-question practical use original fictional models and text alternatives, not an educator-reviewed human anatomy source.
- **Replay:** The bounded v1 transform codec, local adapter and detached replay reference are implemented as components. The existing recorder, base storage, video and exports are unchanged. The preview does not collect or persist visual sidecars from stock sessions, which cannot prove exact base-record ownership across all writers.
- **Timing:** With Motion already running, **Start timing sample** opens a bounded, tab-local diagnostic. **Finish timing sample** shows the JSON. The tap keeps labelled stock attempts, overlay timings, rAF callbacks and observed optional work, not frames, angles or device IDs. Sample stop, camera stop and Study are separate. Closing the tab drops the result; nothing uploads or creates a recording. This is not the physical T01 run or a formal performance sample. See the [paired development workflow](../../tools/kinelab-anatomy-offline/L04-budget/paired-metrics/README.md).

## Checks and limits

The `anatomy-development-*.test.mjs` files are scoped deterministic checks. The launch check exercises HTTP headers and the server marker without opening a browser:

```sh
node --unhandled-rejections=strict --test "apps/kinelab-motion/tests/anatomy-development-*.test.mjs"
python3 -I -B apps/kinelab-motion/tests/test_anatomy_development_serve.py
```

The focused lifecycle browser check uses Python Playwright with a Chromium browser and an isolated, route-fulfilled context. Set `KINELAB_FIXTURE_CHROME` to a local Chrome or Edge executable if not using Playwright's installed Chromium. It uses generated frames, not camera permission or real SDK inference:

```sh
python -B apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py
```

These checks do not qualify a physical camera, supported devices, accessibility, licensed assets, SDK egress, performance, or release. [T01's desktop baseline procedure](t01-desktop.md) is separate; it still needs an authorized physical-camera run. Asset rights and exact-model review (T02), SDK/runtime qualification (T03), and T34–T36 remain open. No deployment is authorized by this preview.
