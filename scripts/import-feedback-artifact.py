"""Import one explicitly selected and digest-pinned GitHub workflow artifact."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import stat
import subprocess
import sys
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("archive", type=Path)
parser.add_argument("--sha256", required=True, help="Trusted digest from the reviewed workflow run")
parser.add_argument("--cli", required=True, type=Path, help="Built launcher from a trusted tooling checkout")
parser.add_argument("--store", required=True, type=Path)
args = parser.parse_args()


def read_observation():
    if args.archive.is_symlink() or not args.archive.is_file():
        raise ValueError("Expected a regular artifact file")
    with args.archive.open("rb") as stream:
        data = stream.read(65537)
    if len(data) > 65536 or hashlib.sha256(data).hexdigest() != args.sha256:
        raise ValueError("Artifact size or digest mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) != 1:
            raise ValueError("Expected exactly one observation")
        entry = entries[0]
        if (entry.orig_filename != "finding.json" or entry.file_size > 32768
                or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG)):
            raise ValueError("Invalid observation entry")
        with archive.open(entry) as stream:
            body = stream.read(32769)
        if len(body) > 32768:
            raise ValueError("Observation too large")
        return body


try:
    observation = read_observation()
    command = ["node", str(args.cli.resolve(strict=True)), "--json", "feedback", "--store", str(args.store)]
    subprocess.run([*command, "import", "-"], input=observation, check=True, timeout=30)
except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
    print(json.dumps({"ok": False, "error": type(exc).__name__}), file=sys.stderr)
    sys.exit(1)
