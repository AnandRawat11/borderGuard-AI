import atexit
import os
import tempfile
import unittest
from pathlib import Path
from starlette.requests import Request

if "DATABASE_URL" not in os.environ:
    _TEMP_DIR = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
    _TEMP_DB_PATH = Path(_TEMP_DIR.name) / "deploy_readiness_test.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{_TEMP_DB_PATH.as_posix()}"

from app import main as app_main  # noqa: E402

atexit.register(app_main.engine.dispose)


class TestDeploymentReadiness(unittest.TestCase):
    def test_cors_origins_strip_trailing_slashes(self):
        raw = "https://borderguard.vercel.app/ , http://localhost:3000/"
        parsed = [
            "*" if o.strip() == "*" else o.strip().rstrip("/")
            for o in raw.split(",")
            if o.strip()
        ]
        self.assertEqual(
            parsed,
            ["https://borderguard.vercel.app", "http://localhost:3000"],
        )

    def test_health_endpoint_responds_ok(self):
        res = app_main.health()
        self.assertEqual(res.status, "ok")

    def test_root_json_metadata_available(self):
        scope = {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(b"accept", b"application/json")],
        }
        req = Request(scope)
        res = app_main.root(req)
        self.assertEqual(res["status"], "online")


if __name__ == "__main__":
    unittest.main()
