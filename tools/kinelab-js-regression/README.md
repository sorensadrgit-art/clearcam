# Supplemental Motion checks

Run `python tools/kinelab-js-regression/run.py /absolute/path/to/chromium` with Python 3.13, npm and Node 24. CI uses the Chromium installed by the browser job. The runner creates a fresh temporary directory for npm ci, generated tests and V8 coverage, then removes it. No live camera or application service is required.

- t21.cjs instruments the existing T21 Chromium suite and adds a native slider click.
- probe.mjs exercises application, overlay, storage, playback, export and error callbacks in four isolated offline contexts.
- extra.mjs adds eleven Node cases using the setup sections of existing tests. In-memory load hooks expose private paths after the measured functions, simulate a rejected optional finish and supply controlled clocks and failures. Production sources on disk stay unchanged.

The 112 targets in targets.tsv are the supplemental inventory from 1f483620. Offsets are UTF-16 positions in the exact checked-in files. Use a checkout without line-ending conversion. On source edits, check moved targets against the original module, function body and name before updating offsets. Preserve the behavior assertion and review any retired target explicitly. Fixture or hook changes can also require updating the supplemental tests. This gate complements the ordinary suites and does not measure whole-project branch coverage.
