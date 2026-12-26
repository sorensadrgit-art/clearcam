"""Focused checks of the local Anatomy development entry; no browser or media."""
import contextlib
import http.client
import http.server
import importlib.util
from pathlib import Path
import subprocess
import sys
import threading
import unittest


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('kinelab_serve', ROOT / 'serve.py')
SERVE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SERVE)
MARKER = b'<meta name="kinelab-anatomy-dev" content="local-preview-v1">'
CLOUD_MARKER_NAME = b'kinelab-anatomy-preview'


@contextlib.contextmanager
def server(handler):
    class Quiet(handler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=ROOT, **kwargs)

        def log_message(self, *_):
            pass

    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Quiet) as instance:
        thread = threading.Thread(target=instance.serve_forever, kwargs={'poll_interval': .02})
        thread.start()
        try:
            yield instance.server_port
        finally:
            instance.shutdown()
            thread.join(timeout=3)


def request(port, method, path, host=None):
    with contextlib.closing(http.client.HTTPConnection('127.0.0.1', port, timeout=3)) as connection:
        connection.request(method, path, headers={} if host is None else {'Host': host})
        response = connection.getresponse()
        return response.status, {key.title(): value for key, value in response.getheaders()}, response.read()


class AnatomyDevelopmentServeTests(unittest.TestCase):
    def test_normal_launch_serves_exact_unmarked_index_even_with_opt_in_query(self):
        with server(SERVE.NoCacheHandler) as port:
            for target in ('/', '/index.html?anatomy-dev=1', '/?mode=anatomy'):
                with self.subTest(target=target):
                    status, headers, page = request(port, 'GET', target)
                    self.assertEqual(status, 200)
                    self.assertIn('no-store', headers['Cache-Control'])
                    self.assertNotIn(MARKER, page)
                    self.assertNotIn(CLOUD_MARKER_NAME, page)
                    self.assertEqual(page, (ROOT / 'index.html').read_bytes())

    def test_development_serves_exactly_one_marker_in_the_index_only(self):
        handler = getattr(SERVE, 'AnatomyDevelopmentHandler', SERVE.NoCacheHandler)
        with server(handler) as port:
            raw = (ROOT / 'index.html').read_bytes()
            expected = raw.replace(b'</head>', b'  ' + MARKER + b'\n</head>')
            self.assertEqual(expected.count(MARKER), 1)
            for target in ('/', '/index.html', '/index.html?mode=motion'):
                with self.subTest(target=target):
                    status, headers, page = request(port, 'GET', target)
                    self.assertEqual(status, 200)
                    self.assertEqual(page, expected)
                    self.assertNotIn(CLOUD_MARKER_NAME, page)
                    self.assertEqual(headers['Content-Length'], str(len(page)))
                    self.assertIn('no-store', headers['Cache-Control'])
                    head_status, head_headers, head = request(port, 'HEAD', target)
                    self.assertEqual((head_status, head), (200, b''))
                    self.assertEqual(head_headers['Content-Length'], headers['Content-Length'])
            status, headers, module = request(port, 'GET', '/src/anatomy/app-bridge.mjs')
            self.assertEqual(status, 200)
            self.assertEqual(headers['Content-Type'], 'text/javascript')
            self.assertEqual(module, (ROOT / 'src/anatomy/app-bridge.mjs').read_bytes())

    def test_reference_meshes_are_served_to_local_development_only(self):
        mesh = '/assets/anatomy/bodyparts3d-4-0/bp3d-left-femur.glb'
        with server(SERVE.NoCacheHandler) as port:
            status, _, body = request(port, 'GET', mesh)
            self.assertEqual((status, body), (200, (ROOT / mesh.lstrip('/')).read_bytes()))
            self.assertTrue(body.startswith(b'Not available.'), 'the published path holds the note, not the mesh')
        with server(SERVE.AnatomyDevelopmentHandler) as port:
            status, _, body = request(port, 'GET', mesh)
            self.assertEqual((status, body), (200, (SERVE.ANATOMY_PACK_ROOT / mesh.lstrip('/')).read_bytes()))
            for outside in ('/assets/anatomy/bodyparts3d-4-0/../../../../prepare.py',
                            '/assets/anatomy/bodyparts3d-4-0/%2e%2e/%2e%2e/%2e%2e/%2e%2e/prepare.py'):
                self.assertEqual(request(port, 'GET', outside)[0], 404)

    def test_development_rejects_an_authority_other_than_its_actual_loopback_address(self):
        handler = getattr(SERVE, 'AnatomyDevelopmentHandler', SERVE.NoCacheHandler)
        with server(handler) as port:
            for address in (f'localhost:{port}', '127.0.0.1:1', 'invalid.example'):
                with self.subTest(address=address):
                    for method in ('GET', 'HEAD'):
                        status, _, page = request(port, method, '/', address)
                        self.assertEqual(status, 400)
                        self.assertNotIn(MARKER, page)

    def test_cli_rejects_nonliteral_loopback_bind_before_starting_the_server(self):
        for host in ('localhost', '0.0.0.0'):
            with self.subTest(host=host):
                result = subprocess.run(
                    [sys.executable, '-I', '-B', str(ROOT / 'serve.py'), '0', '--anatomy-dev', '--host', host],
                    capture_output=True, timeout=3, check=False,
                )
                self.assertEqual(result.returncode, 2)
                self.assertIn(b'--anatomy-dev requires --host 127.0.0.1', result.stderr)
                self.assertEqual(result.stdout, b'')


if __name__ == '__main__':
    unittest.main()
