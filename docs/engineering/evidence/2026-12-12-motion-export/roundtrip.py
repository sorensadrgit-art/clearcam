"""Synthetic migration round trip in a throwaway headless profile (no real data).
Seed synthetic sessions on the source origin, export them with the export page (videos unchecked, per D-M2a),
import them on the canonical origin, and check the result.

Usage: roundtrip.py <source_base> <dest_base> [--legacy-source]

--legacy-source runs the Phase 0 compatibility check against the OLD export page (d45ff824): the source page's
safety copy and module count are recorded but not required (the old page predates them), and the synthetic video is
seeded with the old VideoStore.saveVideo API. Every import-side check is unchanged."""
import json, re, sys, tempfile, pathlib
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

SRC, DST = (u.rstrip('/') for u in sys.argv[1:3])
LEGACY = '--legacy-source' in sys.argv[3:]
ALLOWED = {'{0.scheme}://{0.netloc}'.format(urlsplit(u)) for u in (SRC, DST)}
IDS = ['synthetic-a', 'synthetic-b', 'synthetic-c']
res, fail = {}, []


def check(name, cond, detail=''):
    res[name] = bool(cond)
    if not cond:
        fail.append(f'{name}: {detail}')


def new_page_check(name, cond, detail=''):
    """A property of the reviewed export page; informational only for the legacy source."""
    if LEGACY:
        res[f'(legacy, informational) {name}'] = bool(cond)
    else:
        check(name, cond, detail)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path='C:/Program Files/Google/Chrome/Application/chrome.exe', headless=True)
    ctx = browser.new_context(service_workers='block', permissions=[], accept_downloads=True)
    outbound, errors = [], []

    def route(r):
        u = urlsplit(r.request.url)
        if f'{u.scheme}://{u.netloc}' in ALLOWED:
            r.continue_()
        else:
            outbound.append(r.request.url); r.abort()

    ctx.route('**/*', route)
    page = ctx.new_page()
    src_responses = []
    def capture_source(r):
        src_responses.append((r.url, r.status, r.request.redirected_from is not None))

    page.on('response', capture_source)
    page.on('pageerror', lambda e: errors.append(str(e)))

    # 1. Source origin: export page, seed synthetic sessions + one synthetic video.
    r = page.goto(SRC + '/export.html', wait_until='networkidle')
    check('source export page 200 on same origin', r.ok and page.url.startswith(SRC), (r.status, page.url))
    new_page_check('source page has preserve warning', 'Do not clear site data' in page.content())
    new_page_check('source page has no clear-site-data advice', 'Clear site data /' not in page.content())
    page.evaluate('''async ids => {
      const { defaultSessionStorage: s } = await import('/src/sessions/session-storage.mjs');
      const { defaultVideoStore: v } = await import('/src/sessions/video-store.mjs');
      const { STORAGE_KEY, DEFAULT_SETTINGS } = await import('/src/settings/settings-schema.mjs');
      const settings = structuredClone(DEFAULT_SETTINGS);
      settings.camera.facingMode = 'user';
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      ids.forEach((id, i) => {
        const rec = { id, exerciseId: 'squat', recordedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
          frameCount: 2, frames: [{ timeMs: 0 }, { timeMs: 33 }], durationMs: 900 + i, finalReps: i, hasVideo: i === 0 };
        // The old (d45ff824) store only has saveSession; the reviewed store has insertSession.
        const r = s.insertSession ? s.insertSession(rec) : (s.saveSession(rec), 'saved');
        if (r !== 'saved') throw new Error('seed failed ' + r);
      });
      const blob = new Blob(['synthetic-video'], { type: 'video/webm' });
      const ok = v.saveImportedVideo ? await v.saveImportedVideo(ids[0], blob) : await v.saveVideo(ids[0], blob);
      if (ok === false) throw new Error('video seed');
    }''', IDS)
    src_before = page.evaluate("localStorage.getItem('kinelab_sessions_index_v1')")
    page.reload(wait_until='networkidle')
    expect(page.locator('#export-summary')).to_contain_text('3', timeout=10000)
    res['source summary'] = page.locator('#export-summary').inner_text()
    page.remove_listener('response', capture_source)
    source_origin = urlsplit(SRC)[:2]
    bad = [x for x in src_responses if urlsplit(x[0])[:2] != source_origin or x[1] != 200 or x[2]]
    check('source page and modules all same-origin 200, no redirects', src_responses and not bad, bad)
    new_page_check('source loaded 8 resources (page + 7 modules)', len({u.split('?')[0] for u, _, _ in src_responses}) == 8,
          sorted({u for u, _, _ in src_responses}))
    page.locator('#export-include-videos').uncheck()
    with page.expect_download(timeout=20000) as dl:
        page.locator('#export-all-btn').click()
    download = dl.value
    path = pathlib.Path(tempfile.mkdtemp()) / download.suggested_filename
    download.save_as(path)
    res['export file'] = download.suggested_filename
    check('export is JSON (no videos)', path.suffix == '.json', path.name)
    bundle = json.loads(path.read_text(encoding='utf-8'))
    # With videos unchecked, video entries are metadata only (file is null); no video bytes are exported.
    check('bundle has 3 sessions and no video bytes', len(bundle.get('sessions', [])) == 3
          and all(v.get('file') is None for v in bundle.get('videos', [])),
          (len(bundle.get('sessions', [])), bundle.get('videos')))
    check('bundle carries distinct source camera preference', (bundle.get('settings') or {}).get('camera', {}).get('facingMode') == 'user')
    check('bundle source origin', bundle.get('sourceOrigin') == SRC, bundle.get('sourceOrigin'))
    expect(page.locator('#export-status')).not_to_be_empty(timeout=5000)
    res['export status'] = page.locator('#export-status').inner_text()
    check('source storage unchanged by export', page.evaluate("localStorage.getItem('kinelab_sessions_index_v1')") == src_before)

    # 2. Destination: canonical app, import via the real file input.
    r = page.goto(DST + '/', wait_until='networkidle')
    check('destination load', r.ok, r.status)
    page.locator('#open-recordings').click()
    prompts = []
    page.on('dialog', lambda d: (prompts.append(d.message), d.dismiss()))
    restore = page.locator('#import-bundle-settings')
    read_settings = lambda: page.evaluate("localStorage.getItem('kinelab_motion_settings_v2')")
    settings_before = read_settings()
    check('fresh destination starts with restore settings selected', restore.is_checked())
    restore.uncheck()
    expect(restore).not_to_be_checked()
    with page.expect_file_chooser() as fc:
        page.get_by_role('button', name='Import backup…').click()
    fc.value.set_files(str(path))
    status = page.locator('#continuity-status')
    expect(status).to_contain_text('Import', timeout=10000)
    expect(status).to_contain_text(re.compile(r'3 imported'), timeout=10000)
    res['import status'] = status.inner_text()
    res['import prompts'] = prompts
    ids = page.evaluate("JSON.parse(localStorage.getItem('kinelab_sessions_index_v1') || '[]').map(s => s.id)")
    check('destination lists all 3', sorted(ids) == sorted(IDS), ids)
    check('destination settings unchanged after opting out before file selection', read_settings() == settings_before)
    anatomy_enabled = (json.loads(read_settings() or '{}').get('anatomy') or {}).get('enabled')
    check('destination Anatomy does not become enabled', anatomy_enabled is not True, anatomy_enabled)

    # 3. Re-import the same file: duplicates keep local copy, nothing added.
    expect(restore).not_to_be_checked()
    with page.expect_file_chooser() as fc:
        page.get_by_role('button', name='Import backup…').click()
    fc.value.set_files(str(path))
    page.wait_for_timeout(2000)
    res['re-import status'] = status.inner_text()
    ids2 = page.evaluate("JSON.parse(localStorage.getItem('kinelab_sessions_index_v1') || '[]').map(s => s.id)")
    check('re-import adds nothing', sorted(ids2) == sorted(IDS), ids2)
    check('destination settings unchanged after duplicate import', read_settings() == settings_before)
    check('in-capacity imports needed no confirmation', not prompts, prompts)

    # 4. Source still holds its data after the migration.
    page.goto(SRC + '/export.html', wait_until='networkidle')
    check('source still has 3 sessions', page.evaluate("localStorage.getItem('kinelab_sessions_index_v1')") == src_before)
    source_video = page.evaluate('''async id => {
      const { defaultVideoStore } = await import('/src/sessions/video-store.mjs');
      const blob = await defaultVideoStore.getVideo(id);
      return blob ? await blob.text() : null;
    }''', IDS[0])
    check('source IndexedDB still holds the original synthetic video bytes', source_video == 'synthetic-video')
    check('no outbound requests', not outbound, outbound)
    check('no page errors', not errors, errors)
    browser.close()

res['mode'] = 'legacy-source (Phase 0)' if LEGACY else 'reviewed source'
print(json.dumps(res, indent=1, ensure_ascii=False))
print('FAILURES:', fail or 'none')
sys.exit(1 if fail else 0)
