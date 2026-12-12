"""Disposable Docker Portal with a runner-local TLS endpoint."""
import atexit
import base64
import hashlib
import re
import os
from pathlib import Path
import shlex
import shutil
import ssl
import subprocess
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
PROXY = "caddy:2.8-alpine"
NAME = "portal.mini.test"


def openssl(*args, data=None):
    return subprocess.run(["openssl", *args], input=data, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, check=True).stdout


def certificates(directory):
    ca = directory / "ca.pem"
    openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Mini drill CA",
            "-addext", "basicConstraints=critical,CA:TRUE", "-keyout", directory / "ca.key", "-out", ca)
    openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=" + NAME,
            "-keyout", directory / "leaf.key", "-out", directory / "leaf.csr")
    ext = directory / "leaf.ext"
    ext.write_text(f"subjectAltName=DNS:{NAME},IP:127.0.0.1\nextendedKeyUsage=serverAuth\n")
    leaf = directory / "leaf.pem"
    openssl("x509", "-req", "-in", directory / "leaf.csr", "-CA", ca, "-CAkey", directory / "ca.key",
            "-CAcreateserial", "-days", "2", "-extfile", ext, "-out", leaf)
    pub = openssl("x509", "-in", leaf, "-pubkey", "-noout")
    spki = openssl("pkey", "-pubin", "-outform", "DER", data=pub)
    return (hashlib.sha256(openssl("x509", "-in", ca, "-outform", "DER")).hexdigest(),
            base64.b64encode(hashlib.sha256(spki).digest()).decode())


def proxy_config():
    return ("{\n auto_https disable_redirects\n}\nhttps://" + NAME +
            " {\n tls /tls/leaf.pem /tls/leaf.key\n reverse_proxy portal:7420\n}\n")


def docker(*args, dry=False, capture=False, check=True):
    cmd = ["docker", *map(str, args)]
    print(shlex.join(cmd), flush=True)
    if dry:
        return ""
    return subprocess.run(cmd, check=check, stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.STDOUT if capture else None, text=True).stdout

class Deployment:
    def __init__(self, directory, port, plain_side_port, dry=False):
        self.dir = Path(directory)
        self.ca = self.dir / "ca.pem"
        self.url = f"https://{NAME}:{port}"
        self.plain_side_url = f"http://127.0.0.1:{plain_side_port}"
        self.port, self.plain_side_port, self.dry = port, plain_side_port, dry
        self.prefix = "mini-d4-" + hashlib.sha256(str(directory).encode()).hexdigest()[:12]
        self.portal, self.proxy = self.prefix + "-portal", self.prefix + "-proxy"
        self.tags = {}
        self.actors = []
        self.log = None
        self.network_created = self.proxy_created = False
        self.fingerprint, self.spki = certificates(self.dir)
        self.context = ssl.create_default_context(cafile=str(self.ca))
        (self.dir / "Caddyfile").write_text(proxy_config())
        atexit.register(self.close)

    def docker(self, *args, **options):
        return docker(*args, dry=self.dry, **options)

    def build(self, role, binary):
        context = self.dir / ("build-" + role)
        (context / ".docker-bin").mkdir(parents=True)
        if not self.dry:
            shutil.copy2(binary, context / ".docker-bin/mini")
            for name in ("LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"):
                shutil.copy2(ROOT / name, context)
        self.tags[role] = self.prefix + ":" + role
        self.docker("build", "-f", ROOT / "packaging/docker/Dockerfile", "--target", "runtime",
                    "--build-arg", "BIN_SOURCE=prebuilt", "--build-arg", "RUNTIME_BASE=ubuntu:24.04",
                    "-t", self.tags[role], context)

        shutil.rmtree(context)

    def network(self):
        self.docker("network", "create", self.prefix)
        self.network_created = True
        mounts = []
        for file, dest in (("Caddyfile", "/etc/caddy/Caddyfile"), ("leaf.pem", "/tls/leaf.pem"),
                           ("leaf.key", "/tls/leaf.key")):
            mounts += ["-v", f"{self.dir / file}:{dest}:ro"]
        self.docker("create", "--name", self.proxy, "--network", self.prefix,
                    "-p", f"127.0.0.1:{self.port}:443", *mounts, PROXY)
        self.proxy_created = True
        self.docker("start", self.proxy)

    def start(self, role, data, log, allow_refusal=False):
        Path(data).mkdir(exist_ok=True)
        print(f"Portal TLS {self.url}; OLD host plain-HTTP side port {self.plain_side_url}", flush=True)
        self.docker("create", "--name", self.portal, "--network", self.prefix, "--network-alias", "portal",
                    "--user", f"{os.getuid()}:{os.getgid()}", "-p", f"127.0.0.1:{self.plain_side_port}:7420",
                    "-v", f"{data}:/data", "-e", "MINI_PORTAL_PUBLIC_URL=" + self.url, self.tags[role], "--closed")
        self.log = Path(log)
        self.docker("start", self.portal)
        for _ in range(100):
            state = self.docker("inspect", "-f", "{{.State.Status}}", self.portal, capture=True).strip()
            if state == "exited" or (self.dry and allow_refusal):
                details = self.remove()
                if allow_refusal:
                    return None, details
                raise RuntimeError(f"Portal exited; see {log}")
            try:
                if not self.dry:
                    with urllib.request.urlopen(self.url + "/portal/v1/health", context=self.context, timeout=2) as r:
                        if r.status != 200:
                            continue
                return self, self.snapshot()
            except OSError:
                time.sleep(.2)
        raise RuntimeError("Portal did not become healthy over TLS")

    def snapshot(self, redact=False):
        details = self.docker("logs", self.portal, capture=True)
        self.log.write_text(re.sub(r"(Setup code:\s*)\S+", r"\1[redacted]", details) if redact else details)
        return details

    def remove(self):
        try:
            details = self.snapshot(redact=True)
        finally:
            self.docker("rm", "-fv", self.portal)
        self.log = None
        return details

    def stop(self, kill=False):
        if kill:
            self.docker("kill", self.portal)
        else:
            self.docker("stop", "--signal", "SIGINT", self.portal)
        self.remove()

    def metadata(self):
        return dict(deployment="docker-tls", proxyImage=PROXY, portalImages=self.tags,
                    caSha256=self.fingerprint, tlsPort=self.port, plainSidePort=self.plain_side_port,
                    plainSidePortActors=self.actors)

    def close(self):
        try:
            if self.log:
                self.remove()
        finally:
            if self.proxy_created:
                (self.dir / "proxy.log").write_text(self.docker("logs", self.proxy, capture=True, check=False))
                self.docker("rm", "-fv", self.proxy, check=False)
                self.proxy_created = False
            if self.network_created:
                self.docker("network", "rm", self.prefix, check=False)
                self.network_created = False


def self_test():
    with tempfile.TemporaryDirectory() as temp:
        d = Deployment(temp, 7443, 7480, dry=True)
        for flag, value in (("-verify_hostname", NAME), ("-verify_ip", "127.0.0.1")):
            openssl("verify", "-CAfile", d.ca, flag, value, d.dir / "leaf.pem")
        assert len(base64.b64decode(d.spki)) == 32 and len(d.fingerprint) == 64
        assert "reverse_proxy portal:7420" in (d.dir / "Caddyfile").read_text()
        from contextlib import redirect_stdout
        from io import StringIO
        output = StringIO()
        with redirect_stdout(output):
            d.build("new", "mini")
            d.network()
            d.start("new", d.dir / "data", d.dir / "portal.log")
            d.stop(kill=True)
            d.close()
        for arg in ("--target runtime", "127.0.0.1:7480:7420", "127.0.0.1:7443:443", "docker kill"):
            assert arg in output.getvalue()
    print("Docker-free TLS deployment self-test passed")


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--prepare-runner", action="store_true")
    options = parser.parse_args()
    if options.prepare_runner:
        docker("version")
        docker("pull", PROXY)
    else:
        self_test()
