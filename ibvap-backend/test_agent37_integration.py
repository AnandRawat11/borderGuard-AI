import unittest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from fastapi import HTTPException

from app.database import Base
from app import security
from app.main import (
    get_agent37_settings,
    upsert_agent37_settings,
    delete_agent37_settings,
    ai_investigate_alert,
    ai_surveillance_briefing,
    _coerce_str_list,
    _is_gemini_text_model,
    _discover_gemini_candidates,
    _call_agent37,
)


class TestAgent37Integration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool
        )
        Base.metadata.create_all(bind=cls.engine)
        cls.Session = sessionmaker(bind=cls.engine)

    def setUp(self):
        self.db = self.Session()
        self.admin_payload = {"sub": "admin_user", "role": "admin"}
        self.supervisor_payload = {"sub": "sup_user", "role": "supervisor"}
        self.operator_payload = {"sub": "op_user", "role": "operator"}

    def tearDown(self):
        self.db.close()

    def test_role_security_guards(self):
        # Admin guard rejects operator and supervisor
        admin_guard = security.require_role("admin")
        operator_token = security.create_access_token("operator", "operator")
        with self.assertRaises(HTTPException) as exc:
            admin_guard(token=operator_token, db=self.db)
        self.assertEqual(exc.exception.status_code, 403)

        # Unauthenticated request (no token) raises 401
        with self.assertRaises(HTTPException) as exc:
            admin_guard(token=None, db=self.db)
        self.assertEqual(exc.exception.status_code, 401)

    def test_settings_lifecycle_and_investigation_briefing(self):
        # 1. Initially no key is configured
        s1 = get_agent37_settings(db=self.db, user_payload=self.admin_payload)
        self.assertFalse(s1["configured"])
        self.assertIsNone(s1["masked_key"])

        # 2. Upsert a test key
        res = upsert_agent37_settings(
            body={"api_key": "agent37-demo-key"},
            db=self.db,
            user_payload=self.admin_payload,
        )
        self.assertEqual(res["status"], "saved")
        self.assertTrue(res["configured"])

        # 3. Read back settings — should be masked
        s2 = get_agent37_settings(db=self.db, user_payload=self.admin_payload)
        self.assertTrue(s2["configured"])
        self.assertTrue("*" in s2["masked_key"] or s2["masked_key"] == "****")

        # 4. Generate briefing with supervisor
        briefing_res = ai_surveillance_briefing(
            body={"hours_back": 24},
            db=self.db,
            user_payload=self.supervisor_payload,
        )
        self.assertIn("briefing", briefing_res)
        self.assertEqual(briefing_res["period_hours"], 24)

        # 4b. Create a test alert and run investigation
        from app import models
        test_cam = models.Camera(id="cam-test", name="Test Cam", location="Sector A")
        self.db.add(test_cam)
        test_alert = models.Alert(
            id="EVT-TEST-001",
            type="intrusion",
            sev="high",
            cam_id="cam-test",
            cam_name="Test Cam",
            location="Sector A",
            confidence=94,
            track_id="trk-1",
            detail_enc=security.encrypt_field("Unauthorized individual spotted near fence"),
        )
        self.db.add(test_alert)
        self.db.commit()

        inv_res = ai_investigate_alert(
            body={"alert_id": "EVT-TEST-001"},
            db=self.db,
            user_payload=self.supervisor_payload,
        )
        self.assertIn("investigation", inv_res)
        self.assertEqual(inv_res["alert_id"], "EVT-TEST-001")
        self.assertIn("threat_level", inv_res["investigation"])

        # 5. Delete key
        del_res = delete_agent37_settings(
            db=self.db,
            user_payload=self.admin_payload,
        )
        self.assertEqual(del_res["status"], "deleted")
        self.assertFalse(del_res["configured"])

        # 6. Verify deleted
        s3 = get_agent37_settings(db=self.db, user_payload=self.admin_payload)
        self.assertFalse(s3["configured"])

    def test_local_tactical_analytics_without_external_key(self):
        from app import models

        delete_agent37_settings(db=self.db, user_payload=self.admin_payload)
        cam = models.Camera(id="cam-local-1", name="North Gate", location="Sector Alpha", online=True)
        self.db.merge(cam)
        a1 = models.Alert(
            id="EVT-LOCAL-001",
            type="intrusion",
            sev="high",
            cam_id="cam-local-1",
            cam_name="North Gate",
            location="Sector Alpha",
            confidence=91,
            track_id="trk-local-9",
            detail_enc=security.encrypt_field("Fence tripwire crossed"),
        )
        a2 = models.Alert(
            id="EVT-LOCAL-002",
            type="loiter",
            sev="medium",
            cam_id="cam-local-1",
            cam_name="North Gate",
            location="Sector Alpha",
            confidence=84,
            track_id="trk-local-9",
            detail_enc=security.encrypt_field("Loitering near gate"),
        )
        self.db.merge(a1)
        self.db.merge(a2)
        self.db.commit()

        briefing_res = ai_surveillance_briefing(
            body={"hours_back": 24},
            db=self.db,
            user_payload=self.supervisor_payload,
        )
        self.assertEqual(briefing_res["engine"], "local")
        self.assertGreaterEqual(briefing_res["alert_count"], 2)
        self.assertIn("North Gate", " ".join(briefing_res["briefing"]["hotspot_cameras"]))
        self.assertGreaterEqual(len(briefing_res["briefing"]["patterns_observed"]), 1)

        inv_res = ai_investigate_alert(
            body={"alert_id": "EVT-LOCAL-001"},
            db=self.db,
            user_payload=self.supervisor_payload,
        )
        self.assertEqual(inv_res["engine"], "local")
        self.assertGreaterEqual(inv_res["correlated_count"], 1)
        self.assertEqual(inv_res["investigation"]["threat_level"], "HIGH")
        self.assertGreaterEqual(len(inv_res["investigation"]["timeline"]), 2)

    def test_coerce_str_list_normalizes_objects(self):
        normalized = _coerce_str_list([
            {"cam_name": "CAM-01", "count": 4},
            "Repeated loitering",
        ])
        self.assertEqual(normalized, ["CAM-01 (4 alerts)", "Repeated loitering"])

    def test_gemini_text_model_filter_excludes_tts_and_specialty_models(self):
        self.assertFalse(_is_gemini_text_model("gemini-2.5-flash-preview-tts"))
        self.assertFalse(_is_gemini_text_model("gemini-2.0-flash-exp-image-generation"))
        self.assertFalse(_is_gemini_text_model("text-embedding-004"))
        self.assertFalse(_is_gemini_text_model("gemma-3-27b-it"))
        self.assertTrue(_is_gemini_text_model("gemini-2.5-flash"))
        self.assertTrue(_is_gemini_text_model("gemini-2.5-flash-lite"))
        self.assertTrue(_is_gemini_text_model("gemini-2.0-flash"))

    def test_gemini_fallback_skips_model_400_and_succeeds_on_next_model(self):
        import io
        import json as _json
        import urllib.error
        from unittest.mock import patch

        calls = []

        class _FakeResp:
            def __init__(self, payload):
                self._raw = _json.dumps(payload).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return self._raw

        def fake_urlopen(req, timeout=30):
            url = req.full_url
            calls.append(url)
            if "/v1beta/models?" in url:
                return _FakeResp({
                    "models": [
                        {"name": "models/gemini-2.5-flash-preview-tts", "supportedGenerationMethods": ["generateContent"]},
                        {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
                        {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                    ]
                })
            if "/v1/models?" in url:
                return _FakeResp({"models": []})
            if "gemini-2.5-flash:generateContent" in url:
                raise urllib.error.HTTPError(
                    url,
                    400,
                    "Bad Request",
                    {},
                    io.BytesIO(b'{"error":{"code":400,"message":"Model modality mismatch"}}'),
                )
            if "gemini-2.0-flash:generateContent" in url:
                return _FakeResp({
                    "candidates": [{"content": {"parts": [{"text": "OK"}]}}]
                })
            raise AssertionError(f"Unexpected URL called: {url}")

        with patch("urllib.request.urlopen", side_effect=fake_urlopen):
            cands = _discover_gemini_candidates("AIzaSyFakeTestKey12345")
            self.assertFalse(any("tts" in mod for _, mod in cands))
            self.assertEqual(cands[0], ("v1beta", "gemini-2.5-flash"))

            out = _call_agent37("AIzaSyFakeTestKey12345", [{"role": "user", "content": "Respond with: OK"}])
            self.assertEqual(out, "OK")
            self.assertTrue(any("gemini-2.5-flash:generateContent" in u for u in calls))
            self.assertTrue(any("gemini-2.0-flash:generateContent" in u for u in calls))

    def test_gemini_503_retries_next_model_and_falls_back_to_local_on_total_outage(self):
        import io
        import json as _json
        import urllib.error
        from unittest.mock import patch
        from app import models

        calls = []

        class _FakeResp:
            def __init__(self, payload):
                self._raw = _json.dumps(payload).encode("utf-8")

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return self._raw

        def fake_503_then_ok(req, timeout=30):
            url = req.full_url
            calls.append(url)
            if "/v1beta/models?" in url:
                return _FakeResp({
                    "models": [
                        {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]},
                        {"name": "models/gemini-2.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                    ]
                })
            if "/v1/models?" in url:
                return _FakeResp({"models": []})
            if "gemini-2.5-flash:generateContent" in url:
                raise urllib.error.HTTPError(
                    url, 503, "Service Unavailable", {},
                    io.BytesIO(b'{"error":{"code":503,"message":"High demand","status":"UNAVAILABLE"}}'),
                )
            if "gemini-2.5-flash-lite:generateContent" in url:
                return _FakeResp({"candidates": [{"content": {"parts": [{"text": "OK_LITE"}]}}]})
            raise AssertionError(f"Unexpected URL: {url}")

        with patch("urllib.request.urlopen", side_effect=fake_503_then_ok):
            out = _call_agent37("AIzaSyFakeTestKey12345", [{"role": "user", "content": "Respond with: OK"}])
            self.assertEqual(out, "OK_LITE")
            self.assertTrue(any("gemini-2.5-flash:generateContent" in u for u in calls))
            self.assertTrue(any("gemini-2.5-flash-lite:generateContent" in u for u in calls))

        # Total 503 outage across all external models -> real local-fallback briefing
        cam = models.Camera(id="cam-503-1", name="South Gate", location="Sector South", online=True)
        self.db.merge(cam)
        self.db.merge(models.Alert(
            id="EVT-503-001",
            type="intrusion",
            sev="high",
            cam_id="cam-503-1",
            cam_name="South Gate",
            location="Sector South",
            confidence=89,
            track_id="trk-503",
            detail_enc=security.encrypt_field("Fence crossed during Gemini 503 test"),
        ))
        self.db.commit()

        from app.main import _set_agent37_config
        _set_agent37_config(self.db, "AIzaSyFakeTestKey12345", "admin_user")

        def fake_all_503(req, timeout=30):
            url = req.full_url
            if "/models?" in url:
                return _FakeResp({
                    "models": [{"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]}]
                })
            raise urllib.error.HTTPError(
                url, 503, "Service Unavailable", {},
                io.BytesIO(b'{"error":{"code":503,"message":"High demand","status":"UNAVAILABLE"}}'),
            )

        try:
            with patch("urllib.request.urlopen", side_effect=fake_all_503):
                briefing_res = ai_surveillance_briefing(
                    body={"hours_back": 24},
                    db=self.db,
                    user_payload=self.supervisor_payload,
                )
                self.assertEqual(briefing_res["engine"], "local-fallback")
                self.assertIn("503", briefing_res.get("fallback_reason", ""))
                self.assertGreaterEqual(briefing_res["alert_count"], 1)
        finally:
            delete_agent37_settings(db=self.db, user_payload=self.admin_payload)


if __name__ == "__main__":
    unittest.main()
