# Local development candidate

- Branch: `feat/kinelab-anatomy-development` (local only).
- Exact runtime source commit: `e331635a181055579f12466028770aefb3f68478`; Git tree `3c4fca35c3ccfc7182358181184f15598a0657f2`.
- Merged fork base: `d2b17e11a7299322a8c18045f078afc431833280` (PR #18); five-fix integration commit `b98733877113b80a981c957a10fb36f995132010`.
- Loopback app archive: `kinelab-motion-dev-e331635a1810.zip`, 187 files, 578,869 bytes, SHA-256 `0361c1214c5963ef2c983ad8b582549a05b87696e4fced80847f3901d4d6b122`. Files matched their Git blobs. This source archive runs the app and contains startup instructions; run cross-tree test suites from the full Git checkout. Not a release build.

From that checkout or the unpacked archive, start the explicit developer entry:

```sh
python3 -I -B apps/kinelab-motion/serve.py 4186 --host 127.0.0.1 --anatomy-dev
```

Open `http://127.0.0.1:4186/` once the server reports ready. `4186` is an example, not an assertion that a listener is left running. No camera permission is needed for Study. Motion camera Start is manual and must be consented; the software tests used a generated fixture, not a physical camera. Leave out `--anatomy-dev` for ordinary Motion. Do not proxy or publish the development entry.

Live teaching and timing are optional and off at first entry. Head/Hand assets and stock visual sidecar capture are not enabled. See the [preview guide](local-development.md) and [verification](DEVELOPMENT-VERIFICATION-REPORT.md) for precise behavior and limitations. The release status is [HOLD](RELEASE-HOLD-STATUS.md).
