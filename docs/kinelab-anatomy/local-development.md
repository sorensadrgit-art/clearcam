# KineLab Anatomy: local development preview

This working copy builds on [PR #17](https://github.com/sorensadrgit-art/clearcam/pull/17), merge `9fb3fb1828f50d551aedeee9a879841819105cba`. It is not the production Anatomy MVP. The normal entry does not enable the preview, and no additional Anatomy assets or SDK resources are admitted.

## Preview entry

From the repository root, use a free port. This example uses `4186`:

```sh
python3 -I -B apps/kinelab-motion/serve.py 4186 --host 127.0.0.1 --anatomy-dev
```

The special entry is `http://127.0.0.1:4186/`. The server requires the literal address, refuses a different Host header, and marks only the HTML entry. Query strings, fragments and saved settings cannot opt the normal entry into this preview. Do not expose it through a proxy, tunnel or production host.

- **Live reference:** All Anatomy drawing starts off. **Show body reference** enables a procedural limb and torso guide only while Motion is already running. The separate muscle guide is illustrative; it does not report activation, force, injury, or additional measured angles. Start/Stop remain manual. No live head or hand meshes are supplied.
- **Study:** **Open Study** works without a camera. Entering from live Motion releases the camera; a pending permission request must settle first. Returning does not restart capture. The atlas and four-question practical use original fictional models and text alternatives, not an educator-reviewed human anatomy source.
- **Replay:** This checkpoint does not enable visual replay or store Anatomy sidecars. Motion recording, base sessions, video and exports remain unchanged.

## Checks and limits

The `anatomy-development-*.test.mjs` files are scoped deterministic checks. The launch check exercises HTTP headers and the server marker without opening a browser:

```sh
node --unhandled-rejections=strict --test "apps/kinelab-motion/tests/anatomy-development-*.test.mjs"
python3 -I -B apps/kinelab-motion/tests/test_anatomy_development_serve.py
```

These do not qualify a physical camera, browser/device behavior, accessibility, licensed assets, SDK egress, performance, or release. [T01's desktop baseline procedure](t01-desktop.md) is separate; it still needs an authorized physical-camera run. Asset rights and exact-model review (T02), SDK/runtime qualification (T03), and T34–T36 remain open. No deployment is authorized by this preview.
