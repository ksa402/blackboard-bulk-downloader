"""Sign the extension as a .crx (CRX3) for Chrome, Edge and Brave.

The private key never goes into the repository. It is read from the CRX_KEY environment variable
(the PEM text, as a GitHub Actions secret) or from ../keys/<repo>.pem next to the repositories.
Without a key no .crx is made.
"""
import hashlib
import os
import pathlib
import struct


def _varint(n):
    out = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        out.append(byte | (0x80 if n else 0))
        if not n:
            return bytes(out)


def _field(number, data):
    return _varint((number << 3) | 2) + _varint(len(data)) + data


def find_key(root):
    text = os.environ.get('CRX_KEY', '').strip()
    if text:
        return text.encode()
    path = root.parent / 'keys' / f'{root.name.lower()}.pem'
    return path.read_bytes() if path.is_file() else None


def build(root, zip_path, key_pem):
    """Writes <zip name>.crx beside the zip and returns its path."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    key = serialization.load_pem_private_key(key_pem, password=None)
    public = key.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    crx_id = hashlib.sha256(public).digest()[:16]
    signed_data = _field(1, crx_id)
    archive = pathlib.Path(zip_path).read_bytes()
    message = b'CRX3 SignedData\x00' + struct.pack('<I', len(signed_data)) + signed_data + archive
    signature = key.sign(message, padding.PKCS1v15(), hashes.SHA256())
    header = _field(2, _field(1, public) + _field(2, signature)) + _field(10000, signed_data)
    target = pathlib.Path(zip_path).with_suffix('.crx')
    target.write_bytes(b'Cr24' + struct.pack('<II', 3, len(header)) + header + archive)
    print(f'Created {target.relative_to(root)}')
    return target


def extension_id(key_pem):
    from cryptography.hazmat.primitives import serialization

    public = serialization.load_pem_private_key(key_pem, password=None).public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    return ''.join('abcdefghijklmnop'[b >> 4] + 'abcdefghijklmnop'[b & 15] for b in hashlib.sha256(public).digest()[:16])
