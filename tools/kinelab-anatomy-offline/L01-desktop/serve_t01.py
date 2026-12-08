"""Serve the pinned, read-only KineLab Motion app with a T01-only probe."""
from argparse import ArgumentParser
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile
import re
import ssl
import subprocess

BASE = '4480b94da7a7dbcea053188f4d3674e4540b5989'
APP = 'apps/kinelab-motion/'
ENTRY = b'<script type="module" src="./src/app.mjs?v=2.6"></script>'
PROBE = Path(__file__).with_name('t01-probe.mjs')
FIXTURE_SHA = 'ea9151e447b301985d5d65666551ef863b369a2e0f3a71ddd58abef2e722f96a'
CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/'
MODELS = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/'
CSP = ("default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
       "form-action 'none'; frame-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; "
       f"script-src 'self' 'wasm-unsafe-eval' {CDN}; connect-src 'self' {CDN} {MODELS}; "
       "style-src 'self' 'unsafe-inline'; worker-src 'self' blob:;")
PRIVATE = tuple(map(IPv4Network, ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')))


def private_ip(addr):
    return any(addr in net for net in PRIVATE)


def parse_args(argv=None):
    p = ArgumentParser(description=__doc__)
    p.add_argument('--repo', required=True, type=Path, help='local checkout containing the T01 Git pin')
    p.add_argument('--bind', default='127.0.0.1', help='127.0.0.1, or a specific private IPv4 for verified TLS')
    p.add_argument('--port', default=4173, type=int)
    p.add_argument('--seconds', default=15, type=int, help='measurement window, 5–30 seconds')
    p.add_argument('--cert', type=Path, help='existing full-chain PEM for the trusted HTTPS origin')
    p.add_argument('--key', type=Path, help='matching private key; never copied into the kit')
    p.add_argument('--host', help='private TLS DNS name or cert-matching IP (LAN mode)')
    p.add_argument('--allow-peer', help='one approved private Android IPv4 (LAN mode)')
    p.add_argument('--smoke-clip', type=Path, help='loopback-only replay of the exact T01 test clip; never hardware evidence')
    return p.parse_args(argv)


def validate(cfg):
    ip = IPv4Address(cfg.bind)
    loop = str(ip) == '127.0.0.1'
    if not 0 <= cfg.port <= 65535 or not 5 <= cfg.seconds <= 30:
        raise ValueError('Use a valid port and a 5–30 second measurement window.')
    if bool(cfg.cert) != bool(cfg.key):
        raise ValueError('Provide both --cert and --key, or neither.')
    if loop:
        if cfg.host or cfg.allow_peer:
            raise ValueError('No --host or --allow-peer may be supplied in default loopback mode.')
    else:
        if not private_ip(ip) or not all((cfg.cert, cfg.key, cfg.host, cfg.allow_peer)):
            raise ValueError('Non-loopback mode requires a specific private address, TLS, --host and --allow-peer.')
        if not private_ip(IPv4Address(cfg.allow_peer)) or cfg.allow_peer == cfg.bind:
            raise ValueError('--allow-peer must be the separate private phone IPv4 address.')
        if not re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?', cfg.host.lower()):
            raise ValueError('Use a plain DNS name or IPv4, with no scheme or port, for --host.')
        if cfg.smoke_clip:
            raise ValueError('Replay-smoke mode is loopback only.')
    return loop


def pinned_routes(cfg):
    repo = cfg.repo.resolve(strict=True)
    raw = subprocess.check_output([
        'git', '-C', str(repo), '-c', 'core.autocrlf=false',
        'archive', '--format=zip', BASE, '--', APP.rstrip('/'),
    ])
    with ZipFile(BytesIO(raw)) as z:
        html = z.read(APP + 'index.html')
        if html.count(ENTRY) != 1:
            raise ValueError('The pinned bootstrap anchor is absent or ambiguous.')
        boot = (f'<script type="module" id="t01-probe" src="/__t01__/probe.mjs" '
                f'data-base="{BASE}" data-seconds="{cfg.seconds}" '
                f'data-smoke="{int(bool(cfg.smoke_clip))}"></script>').encode('ascii')
        routes = {'/': ('text/html; charset=utf-8', html.replace(ENTRY, boot, 1)),
                  '/styles.css': ('text/css; charset=utf-8', z.read(APP + 'styles.css')),
                  '/__t01__/probe.mjs': ('text/javascript; charset=utf-8', PROBE.read_bytes())}
        for name in z.namelist():
            if name.startswith(APP + 'src/') and name.endswith('.mjs'):
                routes['/' + name[len(APP):]] = ('text/javascript; charset=utf-8', z.read(name))
    if cfg.smoke_clip:
        with cfg.smoke_clip.open('rb') as f:
            media = f.read(1_000_001)
        if sha256(media).hexdigest() != FIXTURE_SHA:
            raise ValueError('Replay smoke requires the exact pinned T01 public fixture digest.')
        routes['/__t01__/smoke.mp4'] = ('video/mp4', media)
    return routes


def make_server(cfg):
    loop = validate(cfg)
    routes = pinned_routes(cfg)
    hosts = {'127.0.0.1', 'localhost'} if loop else {cfg.host.lower()}
    peers = {'127.0.0.1'} if loop else {cfg.allow_peer}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def allowed(self):
            port = self.server.server_port
            host = self.headers.get('Host', '').lower()
            host_ok = any(host in ({f'{h}:{port}'} | ({h} if port in (80, 443) else set())) for h in hosts)
            return self.client_address[0] in peers and host_ok

        def reply(self, status, mime='text/plain; charset=utf-8', body=b''):
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', CSP)
            self.send_header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.end_headers()
            if self.command != 'HEAD' and body:
                self.wfile.write(body)

        def do_GET(self):
            if not self.allowed():
                self.reply(403)
                return
            location = urlsplit(self.path)
            route = routes.get(location.path) if not location.netloc and not location.scheme else None
            if not route:
                self.reply(404)
            else:
                self.reply(200, *route)

        do_HEAD = do_GET

        def do_POST(self):
            self.reply(405 if self.allowed() else 403)

        do_PUT = do_PATCH = do_DELETE = do_POST

    tls = None
    if cfg.cert:
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.minimum_version = ssl.TLSVersion.TLSv1_2
        tls.load_cert_chain(certfile=cfg.cert, keyfile=cfg.key)
    server = ThreadingHTTPServer((cfg.bind, cfg.port), Handler)
    if tls:
        try:
            server.socket = tls.wrap_socket(server.socket, server_side=True)
        except BaseException:
            server.server_close()
            raise
    return server


def main():
    cfg = parse_args()
    try:
        with make_server(cfg) as server:
            scheme = 'https' if cfg.cert else 'http'
            host = cfg.host or 'localhost'
            mode = 'REPLAY ONLY — not hardware evidence' if cfg.smoke_clip else 'consent-gated camera probe'
            print(f'{BASE}\n{scheme}://{host}:{server.server_port}/ — {mode}', flush=True)
            if cfg.cert:
                print('Open only if the browser trusts this HTTPS certificate without a warning.', flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        print('\nT01 listener closed.')
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f'T01 preflight failed: {exc}') from exc


if __name__ == '__main__':
    main()
