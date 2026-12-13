"""Hosted settings-integrity check on one staging URL (synthetic data, Chrome and Edge).

Usage: settings_integrity_check.py <https-base>
Builds a backup with the deployed continuity module in a source profile (two synthetic sessions, camera mirroring set
to 'off'), then imports it through the Sessions UI in fresh profiles with "Also restore settings" checked:
an intact backup must restore the setting; a backup whose settings were edited after export must still import the
sessions, keep existing settings and report the integrity failure. No network request may leave the origin.
"""
import json, sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip('/')
ORIGIN = '{0.scheme}://{0.netloc}'.format(urlsplit(BASE))
BROWSERS = {'chrome': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'edge': 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}
SETTINGS_KEY = 'kinelab_motion_settings_v2'
BUILD_BACKUP = '''async () => {
  const store = await import('/src/sessions/session-storage.mjs');
  const { SettingsManager } = await import('/src/settings/settings-manager.mjs');
  const { buildBundle } = await import('/src/sessions/continuity-bundle.mjs');
  for (const day of [3, 4]) {
    const outcome = store.defaultSessionStorage.insertSession({ id: `integrity-${day}`, exerciseId: 'lunge',
      recordedAt: `2026-02-0${day}T08:00:00.000Z`, frameCount: 1, frames: [{ timeMs: 0 }], durationMs: 0,
      finalReps: 0, hasVideo: false });
    if (outcome !== 'saved') throw new Error(outcome);
  }
  new SettingsManager().update({ camera: { mirroring: 'off' } });
  const { bundle } = await buildBundle({ sessionStorage: store.defaultSessionStorage, storage: localStorage });
  return JSON.stringify(bundle);
}'''
results: dict = {}
failures: list = []


def expect_true(name, ok, detail=''):
    results[name] = bool(ok)
    if not ok:
        failures.append(f'{name}: {detail}')


with sync_playwright() as pw:
    for browser_name, exe in BROWSERS.items():
        browser = pw.chromium.launch(executable_path=exe, headless=True)
        prefix = f'{browser_name}{browser.version.split(".")[0]}'
        leaked: list = []

        def isolate(context):
            context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(ORIGIN + '/')
                          else (leaked.append(r.request.url), r.abort()))
            return context

        source = isolate(browser.new_context(service_workers='block'))
        page = source.new_page()
        page.goto(BASE + '/', wait_until='networkidle')
        intact = json.loads(page.evaluate(BUILD_BACKUP))
        source.close()
        expect_true(f'{prefix} deployed module exports settings with a whole-bundle checksum',
                    intact['settings']['camera']['mirroring'] == 'off' and intact['integrity'].get('bundleChecksum'))
        edited = json.loads(json.dumps(intact))
        edited['settings']['camera']['mirroring'] = 'on'

        for case, bundle, ok_prefix in (('intact', intact, 'Import complete: 2 imported'),
                                        ('edited-after-export', edited, 'Import partially complete: 2 imported')):
            dest = isolate(browser.new_context(service_workers='block'))
            view = dest.new_page()
            errors: list = []
            view.on('pageerror', lambda e: errors.append(str(e)))
            view.goto(BASE + '/', wait_until='networkidle')
            before = view.evaluate(f"() => localStorage.getItem('{SETTINGS_KEY}')")
            view.locator('#open-recordings').click()
            view.locator('#import-bundle-settings').check(force=True)
            view.locator('#import-bundle-file').set_input_files(files=[{
                'name': f'{case}.json', 'mimeType': 'application/json', 'buffer': json.dumps(bundle).encode()}])
            view.wait_for_function("document.getElementById('continuity-status').textContent.includes('imported')",
                                   timeout=15000)
            status = view.locator('#continuity-status').inner_text()
            after = view.evaluate(f"() => localStorage.getItem('{SETTINGS_KEY}')")
            results[f'{prefix} {case} status'] = status
            expect_true(f'{prefix} {case}: sessions imported', status.startswith(ok_prefix), status)
            if case == 'intact':
                expect_true(f'{prefix} intact: setting restored', json.loads(after or '{}').get('camera', {}).get('mirroring') == 'off', after)
            else:
                expect_true(f'{prefix} edited: settings refused, existing kept',
                            'integrity could not be verified' in status and after == before, (status, after))
            expect_true(f'{prefix} {case}: no page errors', not errors, errors[:3])
            dest.close()
        expect_true(f'{prefix} no request left the origin', not leaked, leaked[:3])
        browser.close()

print(json.dumps(results, indent=1, ensure_ascii=False))
print('FAILURES:', failures or 'none')
sys.exit(1 if failures else 0)
