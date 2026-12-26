"""Development server for KineLab Motion.

Binds to localhost by default: browsers only grant camera access on secure
origins (HTTPS or localhost), and binding every interface would publish the
app directory to the local network. Pass --host 0.0.0.0 to opt in.

Usage: python serve.py [port] [--host HOST] [--anatomy-dev]
The Anatomy development controls are available only at the literal 127.0.0.1
address with --anatomy-dev. The usual static entry stays unchanged.
"""
import argparse
from http import HTTPStatus
import http.server
import io
import os
from pathlib import Path


ANATOMY_DEV_MARKER = b'<meta name="kinelab-anatomy-dev" content="local-preview-v1">'
# Held reference meshes live outside this folder, because static hosts publish everything in it.
ANATOMY_PACK_PATH = ('assets', 'anatomy', 'bodyparts3d-4-0')
ANATOMY_PACK_ROOT = Path(__file__).resolve().parents[2] / 'tools/kinelab-anatomy-offline/reference-atlas/pack'


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.mjs': 'text/javascript',
        '.js': 'text/javascript',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()


class AnatomyDevelopmentHandler(NoCacheHandler):
    """Serve the work-in-progress controls on an explicitly local origin only."""

    def translate_path(self, path):
        local = super().translate_path(path)
        relative = Path(os.path.relpath(local, self.directory))
        return str(ANATOMY_PACK_ROOT / relative) if relative.parts[:3] == ANATOMY_PACK_PATH else local

    def send_head(self):
        address, port = self.server.server_address
        hosts = self.headers.get_all('Host', [])
        expected = [f'127.0.0.1:{port}']
        if address != '127.0.0.1' or (hosts != expected and not (port == 80 and hosts == ['127.0.0.1'])):
            self.send_error(HTTPStatus.BAD_REQUEST, 'Use the literal 127.0.0.1 server address and port')
            return None
        if self.path.partition('?')[0] not in ('/', '/index.html'):
            return super().send_head()

        try:
            source = (Path(self.directory) / 'index.html').read_bytes()
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND, 'Motion entry is unavailable')
            return None
        if source.count(b'</head>') != 1 or ANATOMY_DEV_MARKER in source:
            self.send_error(HTTPStatus.INTERNAL_SERVER_ERROR, 'Motion entry cannot be marked for development')
            return None
        page = source.replace(b'</head>', b'  ' + ANATOMY_DEV_MARKER + b'\n</head>', 1)
        self.send_response(HTTPStatus.OK)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(page)))
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'")
        self.end_headers()
        return io.BytesIO(page)


def main():
    parser = argparse.ArgumentParser(description='Serve apps/kinelab-motion with no-cache headers.')
    parser.add_argument('port', nargs='?', type=int, default=4173)
    parser.add_argument('--host', default='127.0.0.1', help='Interface to bind (default: 127.0.0.1)')
    parser.add_argument('--anatomy-dev', action='store_true', help='Enable local-only Anatomy development controls')
    args = parser.parse_args()
    if args.anatomy_dev and args.host != '127.0.0.1':
        parser.error('--anatomy-dev requires --host 127.0.0.1')

    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    handler = AnatomyDevelopmentHandler if args.anatomy_dev else NoCacheHandler
    with http.server.ThreadingHTTPServer((args.host, args.port), handler) as httpd:
        shown = 'localhost' if not args.anatomy_dev and args.host in ('127.0.0.1', 'localhost') else args.host
        mode = 'Anatomy development, loopback only' if args.anatomy_dev else 'no-cache, multi-threaded'
        print(f'Serving apps/kinelab-motion at http://{shown}:{httpd.server_port} ({mode})', flush=True)
        httpd.serve_forever()


if __name__ == '__main__':
    main()
