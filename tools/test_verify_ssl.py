"""Unit tests for the FSR_VERIFY_SSL fix (lab task 47): a pod run of tools/make_lab_env.py
owns FSR_VERIFY_SSL (a Fabric Studio pod presents a self-signed CA, so a stale true must not
survive a regeneration), and lab_setup's check warns when verification is on against a
self-signed box.

The pod registry, the output file and the TLS peek are stubbed or pointed at temp files;
no network is used and no real .env.lab is touched.

Run: python3 -m unittest tools/test_verify_ssl.py
"""

from __future__ import annotations

import contextlib
import io
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lab_setup  # noqa: E402
import make_lab_env  # noqa: E402

# The pod registry shape make_lab_env reads (single-quoted TOML literals; a '$' stays literal).
POD_TOML = """\
[pods.testpod]
pod_pass = 'pod$pass'

[pods.testpod.devices."Lab/Branch1"]
user = 'admin'
password = 'fgt$pass'
ip = '10.0.0.11'

[pods.testpod.devices."Lab/FortiSOAR"]
user = 'csadmin'
password = 'soar$pass'
ip = '10.0.0.5'
"""

STALE = "FSR_VERIFY_SSL='true'\nFGT_BRANCH1_API_KEY='keepme'\n"


# --- tools/make_lab_env.py: the pod run owns FSR_VERIFY_SSL -------------------------------

class MakeLabEnvTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name) / ".env.lab"
        self.hosts = Path(tmp.name) / "hosts.toml"
        self.hosts.write_text(POD_TOML, encoding="utf-8")
        for patcher in (mock.patch.object(make_lab_env, "OUT", self.out),
                        mock.patch.object(make_lab_env, "HOSTS_TOML", self.hosts)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_tool(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = make_lab_env.main(list(argv))
        env = make_lab_env.read_env(self.out) if self.out.exists() else {}
        return code, env, out.getvalue(), err.getvalue()

    def pod_args(self, *extra):
        return ["--pod", "testpod", "--fabric", "Lab", "--fsr-port", "1443", *extra]

    def test_first_pod_run_writes_verify_ssl_false(self):
        code, env, _, err = self.run_tool(*self.pod_args())
        self.assertEqual(code, 0, err)
        self.assertEqual(env["FSR_VERIFY_SSL"], "false")
        self.assertEqual(env["FSR_BASE_URL"], "https://testpod:1443")
        self.assertNotIn("note:", err)   # nothing to fix on a first run: no note

    def test_regeneration_overrides_a_stale_true(self):
        # The regression: setdefault kept an old true, and every pod login then failed on
        # the self-signed Fabric Studio certificate.
        self.out.write_text(STALE, encoding="utf-8")
        code, env, _, err = self.run_tool(*self.pod_args())
        self.assertEqual(code, 0, err)
        self.assertEqual(env["FSR_VERIFY_SSL"], "false")
        self.assertEqual(env["FGT_BRANCH1_API_KEY"], "keepme")   # the rest of the file is kept
        self.assertIn("FSR_VERIFY_SSL reset to false", err)      # say what was overridden

    def test_set_flag_is_the_operator_override(self):
        # Verification back on is an explicit choice: --set runs after the pod block and wins.
        self.out.write_text(STALE, encoding="utf-8")
        code, env, _, err = self.run_tool(*self.pod_args("--set", "FSR_VERIFY_SSL=true"))
        self.assertEqual(code, 0, err)
        self.assertEqual(env["FSR_VERIFY_SSL"], "true")
        self.assertNotIn("note:", err)   # the operator already said so; no "reset" note

    def test_without_pod_arguments_the_file_value_is_kept(self):
        # Only a pod run owns the key: a --set-only regeneration (one key in place) must not
        # reach into it.
        self.out.write_text(STALE, encoding="utf-8")
        code, env, _, _ = self.run_tool("--set", "OTHER=1")
        self.assertEqual(code, 0)
        self.assertEqual(env["FSR_VERIFY_SSL"], "true")


# --- the self-signed test on a DER certificate --------------------------------------------

def tlv(tag: int, content: bytes) -> bytes:
    return bytes([tag, len(content)]) + content     # short-form lengths only; vectors are small


def name(common_name: str) -> bytes:
    cn = tlv(0x06, bytes.fromhex("550403")) + tlv(0x0C, common_name.encode())   # 2.5.4.3 = CN
    return tlv(0x30, tlv(0x31, tlv(0x30, cn)))      # Name = RDNSequence = SEQUENCE OF SET OF ATV


def validity() -> bytes:
    return tlv(0x30, tlv(0x17, b"251231235959Z") + tlv(0x17, b"261231235959Z"))


def cert(issuer: bytes, subject: bytes, version_field: bool = True) -> bytes:
    head = (tlv(0xA0, tlv(0x03, b"\x02\x01\x02")) if version_field else b"")   # [0] EXPLICIT version
    tbs = tlv(0x30,
              head
              + tlv(0x02, b"\x01\x01")                                     # serialNumber
              + tlv(0x30, tlv(0x06, bytes.fromhex("2a864886f70d01010b")))  # signatureAlgorithm
              + issuer + validity() + subject)
    return tlv(0x30, tbs + tlv(0x30, b"") + tlv(0x03, b"\x00\xab\xcd"))


class SelfSignedCertTests(unittest.TestCase):
    def test_issuer_equal_to_subject_is_self_signed(self):
        self.assertIs(lab_setup._x509_issuer_eq_subject(cert(name("pod"), name("pod"))), True)

    def test_a_ca_issued_leaf_is_not_self_signed(self):
        self.assertIs(lab_setup._x509_issuer_eq_subject(cert(name("Lab CA"), name("pod"))), False)

    def test_a_v1_certificate_without_the_version_field_parses(self):
        self.assertIs(lab_setup._x509_issuer_eq_subject(
            cert(name("pod"), name("pod"), version_field=False)), True)

    def test_unparseable_bytes_answer_none_instead_of_raising(self):
        self.assertIsNone(lab_setup._x509_issuer_eq_subject(b""))
        self.assertIsNone(lab_setup._x509_issuer_eq_subject(b"\x30\x05trunc"))
        self.assertIsNone(lab_setup._x509_issuer_eq_subject(b"\x03\x02\x01garbage"))

    def test_the_live_peek_answers_none_without_a_box(self):
        # Not https, or a port nothing listens on: None means "cannot tell", never a guess.
        self.assertIsNone(lab_setup.cert_is_self_signed("http://pod:1443"))
        self.assertIsNone(lab_setup.cert_is_self_signed("https://127.0.0.1:1"))
        self.assertIsNone(lab_setup.cert_is_self_signed(""))


# --- lab_setup check: the warning ----------------------------------------------------------

class WarnVerifySslTests(unittest.TestCase):
    def run_warn(self, env, self_signed=True):
        err = io.StringIO()
        with mock.patch.object(lab_setup, "cert_is_self_signed", return_value=self_signed), \
                contextlib.redirect_stderr(err):
            lab_setup.warn_verify_ssl(env)
        return err.getvalue()

    def test_warns_when_verify_is_on_against_a_self_signed_box(self):
        err = self.run_warn({"FSR_BASE_URL": "https://pod:1443", "FSR_VERIFY_SSL": "true"})
        self.assertIn("WARNING: FSR_VERIFY_SSL is on", err)
        self.assertIn("make_lab_env.py", err)   # the fix is named, not just the problem

    def test_the_default_is_verification_on_so_it_warns_too(self):
        err = self.run_warn({"FSR_BASE_URL": "https://pod:1443"})
        self.assertIn("WARNING: FSR_VERIFY_SSL is on", err)

    def test_verify_off_is_silent(self):
        for value in ("0", "false", "no"):
            self.assertEqual(self.run_warn({"FSR_BASE_URL": "https://pod:1443",
                                            "FSR_VERIFY_SSL": value}), "")

    def test_a_ca_signed_box_or_an_unreachable_one_is_silent(self):
        self.assertEqual(self.run_warn({"FSR_BASE_URL": "https://pod:1443"}, self_signed=False), "")
        self.assertEqual(self.run_warn({"FSR_BASE_URL": "https://pod:1443"}, self_signed=None), "")

    def test_check_warns_before_the_login_fails(self):
        # The stale-true failure happens inside the client's eager authentication: the warning
        # must already be on screen when the build dies, not buried under its traceback.
        env = {"FSR_BASE_URL": "https://pod:1443", "FSR_USERNAME": "csadmin", "FSR_PASSWORD": "pw"}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(lab_setup, "cert_is_self_signed", return_value=True), \
                mock.patch.object(lab_setup, "build_client",
                                  side_effect=OSError("certificate verify failed: self-signed")), \
                mock.patch.object(lab_setup, "resolve_env", return_value=env), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = lab_setup.main(["check"])
        self.assertEqual(code, 1)
        self.assertIn("WARNING: FSR_VERIFY_SSL is on", err.getvalue())
        self.assertIn("certificate verify failed", out.getvalue())


class LiveTlsProbeTests(unittest.TestCase):
    """End-to-end on localhost with openssl-made certificates (skipped without openssl):
    the probe reads a real handshake, not only the synthetic DER vectors."""

    @classmethod
    def setUpClass(cls):
        if shutil.which("openssl") is None:
            raise unittest.SkipTest("openssl not available")
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        run = lambda *args: subprocess.run(["openssl", *args], cwd=tmp.name, check=True,
                                           capture_output=True)
        run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key",
            "-out", "ca.pem", "-subj", "/CN=Lab CA", "-days", "2")
        run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "self.key",
            "-out", "self.pem", "-subj", "/CN=pod", "-days", "2")
        run("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key",
            "-out", "leaf.csr", "-subj", "/CN=pod")
        run("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key",
            "-CAcreateserial", "-out", "leaf.pem", "-days", "2")
        cls.dir = tmp.name

    def serve_once(self, certfile: str, keyfile: str) -> int:
        """One localhost TLS handshake with the given certificate; returns its port."""
        import socket
        import ssl
        import threading

        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(Path(self.dir) / certfile, Path(self.dir) / keyfile)
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        self.addClassCleanup(srv.close)

        def serve():
            try:
                conn, _ = srv.accept()
                with ctx.wrap_socket(conn, server_side=True):
                    pass
            except OSError:
                pass

        threading.Thread(target=serve, daemon=True).start()
        return srv.getsockname()[1]

    def test_a_self_signed_certificate_is_true(self):
        port = self.serve_once("self.pem", "self.key")
        self.assertIs(lab_setup.cert_is_self_signed(f"https://127.0.0.1:{port}"), True)

    def test_a_ca_signed_certificate_is_false(self):
        port = self.serve_once("leaf.pem", "leaf.key")
        self.assertIs(lab_setup.cert_is_self_signed(f"https://127.0.0.1:{port}"), False)


if __name__ == "__main__":
    unittest.main()
