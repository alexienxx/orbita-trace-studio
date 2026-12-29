"""Build a reproducible offline kit. Signing is a separate release step."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"


def package():
    subprocess.run(["node", "tests/build-check.mjs"], cwd=ROOT, check=True)
    names = ("Orbita.html", "Orbita-Check.html", "START-HERE.txt", "LICENSE", "NOTICE", "kit.cdx.json")
    payload = {}
    for name in names:
        source = DIST / name
        if source.is_symlink() or source.resolve().parent != ROOT / "dist":
            raise ValueError("Unexpected kit path")
        payload[name] = source.read_bytes()
    if payload["Orbita.html"] != (ROOT / "Orbita.html").read_bytes():
        raise ValueError("Stale standalone build")
    manifest = json.loads(payload["kit.cdx.json"])
    actual = [[c["name"], c["hashes"]] for c in manifest["components"]]
    expected = [[name, [{"alg": "SHA-256", "content": hashlib.sha256(payload[name]).hexdigest()}]]
                for name in names[:-1]]
    if actual != expected:
        raise ValueError("Inventory mismatch")
    buf = io.BytesIO()
    with ZipFile(buf, "w") as archive:
        for name, data in payload.items():
            item = ZipInfo(name)
            item.create_system = 3
            item.external_attr = 0o100600 << 16
            archive.writestr(item, data)
    with ZipFile(buf) as archive:
        if archive.namelist() != list(names) or any(
                archive.read(name) != data for name, data in payload.items()):
            raise ValueError("Kit verification failed")
    return buf.getvalue()


if __name__ == "__main__":
    result = package()
    digest = hashlib.sha256(result).hexdigest()
    target = DIST / ("Orbita-build-" + digest[:12] + ".zip")
    try:
        with target.open("xb") as out:
            out.write(result)
    except FileExistsError:
        if target.is_symlink() or not target.is_file() or target.stat().st_size != len(result):
            raise ValueError("Unexpected existing kit") from None
    if target.read_bytes() != result:
        raise ValueError("Existing kit differs")
    print(target.name, digest)
