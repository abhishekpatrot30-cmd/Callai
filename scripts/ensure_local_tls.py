"""Generate a local SAN CA + TLS certificate for HTTPS development and LAN testing."""

from __future__ import annotations

import datetime as dt
import ipaddress
import socket
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID


def _discover_local_ips() -> list[str]:
    ips = {"127.0.0.1", "::1"}
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None):
            addr = info[4][0]
            if "%" in addr:
                addr = addr.split("%", 1)[0]
            ips.add(addr)
    except OSError:
        pass
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    return sorted(ips)


def ensure_local_tls_certs(certs_dir: Path) -> tuple[Path, Path, Path]:
    certs_dir.mkdir(parents=True, exist_ok=True)
    ca_cert_path = certs_dir / "callmate-local-ca.pem"
    ca_key_path = certs_dir / "callmate-local-ca-key.pem"
    srv_cert_path = certs_dir / "localhost.pem"
    srv_key_path = certs_dir / "localhost-key.pem"

    now = dt.datetime.now(dt.timezone.utc)

    if ca_cert_path.exists() and ca_key_path.exists():
        ca_key = serialization.load_pem_private_key(ca_key_path.read_bytes(), password=None)
        ca_cert = x509.load_pem_x509_certificate(ca_cert_path.read_bytes())
    else:
        ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        ca_name = x509.Name(
            [
                x509.NameAttribute(NameOID.ORGANIZATION_NAME, "CallMate AI Local Dev"),
                x509.NameAttribute(NameOID.COMMON_NAME, "CallMate AI Local Root CA"),
            ]
        )
        ca_cert = (
            x509.CertificateBuilder()
            .subject_name(ca_name)
            .issuer_name(ca_name)
            .public_key(ca_key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(days=1))
            .not_valid_after(now + dt.timedelta(days=3650))
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
            .add_extension(
                x509.KeyUsage(
                    digital_signature=True,
                    key_encipherment=False,
                    key_cert_sign=True,
                    crl_sign=True,
                    content_commitment=False,
                    data_encipherment=False,
                    key_agreement=False,
                    encipher_only=False,
                    decipher_only=False,
                ),
                critical=True,
            )
            .sign(ca_key, hashes.SHA256())
        )
        ca_key_path.write_bytes(
            ca_key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            )
        )
        ca_cert_path.write_bytes(ca_cert.public_bytes(serialization.Encoding.PEM))

    srv_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    san_entries: list[x509.GeneralName] = [x509.DNSName("localhost"), x509.DNSName("callmate.local")]
    for raw_ip in _discover_local_ips():
        try:
            san_entries.append(x509.IPAddress(ipaddress.ip_address(raw_ip)))
        except ValueError:
            continue

    srv_name = x509.Name(
        [
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "CallMate AI"),
            x509.NameAttribute(NameOID.COMMON_NAME, "localhost"),
        ]
    )
    srv_cert = (
        x509.CertificateBuilder()
        .subject_name(srv_name)
        .issuer_name(ca_cert.subject)
        .public_key(srv_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(days=1))
        .not_valid_after(now + dt.timedelta(days=825))
        .add_extension(x509.SubjectAlternativeName(san_entries), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),
            critical=False,
        )
        .sign(ca_key, hashes.SHA256())
    )

    srv_key_path.write_bytes(
        srv_key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    srv_cert_path.write_bytes(srv_cert.public_bytes(serialization.Encoding.PEM))
    return srv_cert_path, srv_key_path, ca_cert_path


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    cert_p, key_p, ca_p = ensure_local_tls_certs(root / "certs")
    print(f"Generated TLS cert: {cert_p}")
    print(f"Generated TLS key:  {key_p}")
    print(f"Local Root CA:      {ca_p}")
