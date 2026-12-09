# Formal qualification plan — prepare only

Prepared against `e331635a181055579f12466028770aefb3f68478`. Any later candidate requires fresh commit/tree/artifact and policy/evidence pins. No formal tests below were executed in this implementation phase. Report an unavailable device or control as **NOT RUN**, not PASS.

| Platform / scenario | Candidate observations to collect |
| --- | --- |
| Desktop Chrome only (T01 baseline) | Consented standalone physical camera; Squat, model Auto, angles Auto, 720p, explicit Start/Stop, no recording/upload; continuous same-side hip and knee coverage and independent adjudication. Verify exact device, settings, negotiated mode and lifecycle per [T01](t01-desktop.md). No Android for T01 only. |
| Desktop Chrome/Edge; Firefox + NVDA | Normal OFF startup and no optional runtime/assets; explicit opt-in; missing/lost source clears; camera denial, late acquisition, restart and flip; real timeline/persistence behavior when enabled; screen-reader and keyboard controls. |
| macOS Safari + VoiceOver; iOS Safari + VoiceOver where supported | Device/SDK/WebGL compatibility; rotate and background; loss/gap behavior; touch, return from camera-free Study and no hidden resource work. |
| Target Android Chrome + TalkBack | Portrait and landscape; orientation/mirroring and crop; budget, reduced motion, screen reader, Study with permission denied and privacy controls. |
| All applicable platforms | Context loss, interrupted loads and storage, unavailable asset/corrupt resource, stop during initialization, repeated enable/disable, privacy/egress and visible reasons for unavailable capabilities. Recheck focus/announcements and safe activation without pointer or color. |

- Pin the candidate, browser/OS/device/runtime/model/delegate, source, orientation, consent, commands, counts and exit codes. Preserve capture/presentation/callback clocks separately and observe real displays and formed cleanup; don't equate rAF or video callback cadence with display FPS.
- Original concurrent criteria: p95 core capture-to-overlay at most 115% of matched baseline; valid-pose coverage loss at most 5 percentage points; identical core angles/reps at identical source frames. Targets 30 FPS mobile, 60 FPS capable desktop, 10-minute soak, 20 start/stop/flip cycles with no growing resource count, synthetic projection within 1 px. A failed or unobserved gate keeps combined mode disabled.
- Accessibility: use keyboard-only sequences and screen-reader task flows for setup, Study selection and quiz feedback, consent and deletion, and errors. Test focus restore, names, status and motion at 200%/400% zoom, high contrast and reduced motion. Record actual accessibility tooling/device, outcome and the blocking symptom. Do not collect participant recordings or identity data unless separately authorized.
- Independent T35 reviewers check this exact source/artifact for correctness, security/privacy, licensing, educator content, accessibility and performance, and run the separately authorized staging rollback procedure. T36 remains HOLD pending these results and written owner authorization.
