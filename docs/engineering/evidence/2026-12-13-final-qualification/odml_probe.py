"""Capture (and block) MediaPipe's ODML logging request on the staging candidate. Synthetic fake camera only.
Prints the method, URL, headers and decoded body so its contents can be classified. Usage: odml_probe.py <base>"""
import base64, json, sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

BASE = sys.argv[1].rstrip('/')
ORIGIN = '{0.scheme}://{0.netloc}'.format(urlsplit(BASE))
seen = []
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='C:/Program Files/Google/Chrome/Application/chrome.exe', headless=True,
                           args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
    ctx = b.new_context(service_workers='block')
    ctx.grant_permissions(['camera'], origin=ORIGIN)

    def route(r):
        req = r.request
        if req.url.startswith(ORIGIN + '/') or (urlsplit(req.url).hostname in {'cdn.jsdelivr.net', 'storage.googleapis.com'}
                                                and req.method == 'GET'):
            r.continue_()
            return
        body = req.post_data_buffer or b''
        try:
            decoded = body.decode('utf-8')
        except UnicodeDecodeError:
            decoded = 'base64:' + base64.b64encode(body).decode()
        seen.append({'method': req.method, 'url': req.url, 'headers': {k: v for k, v in req.headers.items()
                     if k.lower() in ('content-type', 'origin', 'referer')}, 'bytes': len(body), 'body': decoded[:4000]})
        r.abort()

    ctx.route('**/*', route)
    page = ctx.new_page()
    page.goto(BASE + '/', wait_until='networkidle')
    page.locator('#start-button').click()
    expect(page.locator('#capture-label')).to_have_text('LIVE', timeout=30000)
    page.wait_for_timeout(8000)
    page.locator('#stop-button').click()
    page.wait_for_timeout(2000)
    b.close()
print(json.dumps(seen, indent=1))
