"""Exercise the reference importer against bounded local ZIP fixtures."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile


class ArtifactTest(unittest.TestCase):
    def test_only_digest_pinned_single_observation_is_imported(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            report = json.loads(Path("docs/examples/feedback/capability.json").read_text())
            report.update(schemaVersion=1, id="219233c2-35e9-43dc-b64a-87691b5e9752", createdAt="2026-01-01T00:00:00Z")
            for filename, correct_digest, expected in [
                    ("finding.json", True, 0), ("../finding.json", True, 1), ("finding.json", False, 1)]:
                with self.subTest(filename=filename, correct_digest=correct_digest):
                    buf = io.BytesIO()
                    with zipfile.ZipFile(buf, "w") as archive:
                        archive.writestr(filename, json.dumps(report))
                    data = buf.getvalue()
                    file = directory / "artifact.zip"
                    file.write_bytes(data)
                    digest = hashlib.sha256(data).hexdigest() if correct_digest else "0" * 64
                    result = subprocess.run([sys.executable, "scripts/import-feedback-artifact.py", str(file),
                                             "--sha256", digest, "--cli", "dist/cli/fdo.cjs",
                                             "--store", str(directory / "private")], capture_output=True)
                    self.assertEqual(result.returncode, expected, result.stderr)


if __name__ == "__main__":
    unittest.main()
