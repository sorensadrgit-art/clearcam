# T11 detached renderer lifecycle witness

Run from the repo root using Node 24.23.0, or Node 26.12.1 with `--no-webstorage`:

```sh
node --unhandled-rejections=strict tools/kinelab-anatomy-offline/T11-renderer-lifecycle/browser-smoke.mjs \
  <local-pinned-playwright-1.65.1/index.mjs> <installed-chrome-or-edge-executable>
```

The runner uses a fresh headless browser context, software WebGL (SwiftShader), and an offline, allowlisted module route. No server or app is started. A missing WebGL2 context or `WEBGL_lose_context` extension is reported as unavailable (exit 2), not a pass. Assertion failures exit nonzero.

The fixture calls the existing `createQualifiedLiveScene`, which uses the existing `createAnatomyRenderer`. The browser supplies real WebGL, trusted loss/restored events, and pixel readback. A small injected **test double** accepts the Three-shaped interface and scissor-clears a procedural marker; its decoder uses an invented empty GLB. This does not exercise Three.js, GLTFLoader, materials, licensed packs, or a GPU. The stock control runs the existing frame-angle calculation and paints a neighboring 2D canvas on caller ticks; the Motion app is not launched.

The sequence covers the native interval after GL becomes unusable but before the DOM event, a lost viewport superseded by a newer size, and caller-only repaint after restore. On the same borrowed context, it then withdraws a pending decoder and retires an active scene during a second loss. The context owner restores and opens a successor; late cleanup must neither borrow the context nor touch the successor's pixels, and the pending binding may close only after its pack finishes closing. No qualified placement mapping or T21 controls are installed by this witness.
