import unittest
import inspect
from unittest.mock import AsyncMock
from unittest.mock import patch

from fastapi import HTTPException

from app import security


class TestSecurityHardening(unittest.TestCase):
    def test_guest_operator_is_rejected_by_default(self):
        checker = security.require_role("operator", allow_guest_operator=True)
        with self.assertRaises(HTTPException) as raised:
            checker(token=None, db=None)
        self.assertEqual(raised.exception.status_code, 401)

    def test_guest_operator_can_only_be_enabled_in_non_production(self):
        checker = security.require_role("operator", allow_guest_operator=True)
        with patch.object(security, "ALLOW_GUEST_OPERATOR", True):
            self.assertEqual(checker(token=None, db=None)["sub"], "guest_operator")
        with patch.object(security, "ENV", "production"), patch.object(
            security, "ALLOW_GUEST_OPERATOR", False
        ):
            with self.assertRaises(HTTPException) as raised:
                checker(token=None, db=None)
        self.assertEqual(raised.exception.status_code, 401)

    def test_invalid_tokens_do_not_expose_jwt_error(self):
        with self.assertRaises(HTTPException) as raised:
            security.validate_token("not-a-token")
        self.assertEqual(raised.exception.detail, "Invalid authentication token")

    def test_stream_requires_a_token(self):
        from app.main import camera_stream

        with self.assertRaises(HTTPException) as raised:
            camera_stream("cam-1", None, None)
        self.assertEqual(raised.exception.status_code, 401)

    def test_websocket_requires_a_token(self):
        from app.main import ws_alerts

        websocket = AsyncMock()
        import asyncio

        asyncio.run(ws_alerts(websocket, token=None))
        websocket.close.assert_awaited_once_with(code=1008)

    def test_camera_toggle_requires_admin_role(self):
        from app.main import toggle_camera

        dependency = inspect.signature(toggle_camera).parameters["user_payload"].default.dependency
        operator_token = security.create_access_token("operator", "operator")
        with self.assertRaises(HTTPException) as raised:
            dependency(token=operator_token, db=None)
        self.assertEqual(raised.exception.status_code, 403)

    def test_single_frame_requires_token_or_grant(self):
        from app.main import get_camera_single_frame

        with self.assertRaises(HTTPException) as raised:
            get_camera_single_frame("cam-1", token=None, grant=None, db=None)
        self.assertEqual(raised.exception.status_code, 401)

    def test_browser_grant_cannot_be_used_as_bearer_token(self):
        grant = security.create_browser_grant(
            {"sub": "operator", "role": "admin", "site_ids": ["*"]},
            "camera_stream",
            "cam-1",
        )
        with self.assertRaises(HTTPException) as raised:
            security.validate_token(grant)
        self.assertEqual(raised.exception.status_code, 401)
        self.assertEqual(
            security.validate_browser_grant(grant, "camera_stream", "cam-1")["resource_id"],
            "cam-1",
        )

    def test_supervisor_routes_ignore_guest_operator_fallback(self):
        checker = security.require_role("supervisor", allow_guest_operator=True)
        with patch.object(security, "ALLOW_GUEST_OPERATOR", True):
            with self.assertRaises(HTTPException) as raised:
                checker(token=None, db=None)
            self.assertEqual(raised.exception.status_code, 401)


class TestPhase2PipelineAndLedgerFixes(unittest.TestCase):
    def setUp(self):
        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker
        from app.database import Base

        self.engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
        Base.metadata.create_all(bind=self.engine)
        SessionMaker = sessionmaker(bind=self.engine)
        self.db = SessionMaker()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_ledger_chain_stays_intact_across_alert_disposition(self):
        from datetime import datetime
        from app import ledger, models

        cam = models.Camera(id="cam-ledger-test", site_id="site-alpha", name="Gate 1", location="North", online=True)
        self.db.add(cam)
        alert = models.Alert(
            id="EVT-LEDGER-1",
            site_id="site-alpha",
            type="intrusion",
            sev="high",
            cam_id="cam-ledger-test",
            cam_name="Gate 1",
            location="North",
            ts=datetime.utcnow(),
            reviewed=False,
            state="open",
        )
        self.db.add(alert)
        self.db.commit()

        rec = ledger.append_to_ledger(self.db, alert)
        self.assertEqual(rec.site_id, "site-alpha")
        self.assertTrue(ledger.verify_chain(self.db).intact)

        alert.reviewed = True
        alert.state = "acknowledged"
        self.db.commit()
        self.assertTrue(ledger.verify_chain(self.db).intact)

    def test_escalate_alert_records_previous_state_and_evidence_schema(self):
        import asyncio
        from datetime import datetime
        from app import models, schemas
        from app.main import escalate_alert, get_alert_evidence

        cam = models.Camera(id="cam-esc-1", site_id="site-alpha", name="Sector A", location="West", online=True)
        self.db.add(cam)
        alert = models.Alert(
            id="EVT-ESC-1",
            site_id="site-alpha",
            type="intrusion",
            sev="high",
            cam_id="cam-esc-1",
            cam_name="Sector A",
            location="West",
            ts=datetime.utcnow(),
            reviewed=False,
            state="open",
            evidence_hash="sha256-abc123",
        )
        self.db.add(alert)
        self.db.commit()

        user = {"sub": "supervisor", "role": "supervisor", "site_ids": ["*"]}
        req = schemas.AlertEscalateRequest(escalation_target="tactical_team", deadline_minutes=5, notes="Check perimeter")
        with patch("app.main.manager.broadcast", AsyncMock()):
            asyncio.run(escalate_alert("EVT-ESC-1", req, db=self.db, user_payload=user))

        disp = self.db.query(models.AlertDisposition).filter(models.AlertDisposition.alert_id == "EVT-ESC-1").first()
        self.assertIsNotNone(disp)
        self.assertEqual(disp.previous_state, "open")
        self.assertEqual(disp.new_state, "escalated")

        ev = get_alert_evidence("EVT-ESC-1", db=self.db, user_payload=user)
        self.assertIsInstance(ev, schemas.AlertEvidenceOut)
        dumped = ev.model_dump(by_alias=True)
        self.assertEqual(dumped["alertId"], "EVT-ESC-1")
        self.assertEqual(dumped["siteId"], "site-alpha")
        self.assertFalse(dumped["hasSnapshot"])

    def test_delete_camera_preserves_alerts_as_archived(self):
        from datetime import datetime
        from app import models
        from app.main import alert_to_out, delete_camera

        cam = models.Camera(id="cam-del-1", site_id="site-alpha", name="Tower 9", location="East", online=True)
        self.db.add(cam)
        rule = models.FenceRule(
            id="rule-del-1",
            site_id="site-alpha",
            camera_id="cam-del-1",
            name="East Line",
            coordinates=[[0.0, 50.0], [100.0, 50.0]],
        )
        alert = models.Alert(
            id="EVT-DEL-1",
            site_id="site-alpha",
            type="intrusion",
            sev="med",
            cam_id="cam-del-1",
            cam_name="Tower 9",
            location="East",
            ts=datetime.utcnow(),
        )
        self.db.add(rule)
        self.db.add(alert)
        self.db.commit()

        user = {"sub": "admin", "role": "admin", "site_ids": ["*"]}
        res = delete_camera("cam-del-1", db=self.db, user_payload=user)
        self.assertEqual(res["status"], "deleted")

        self.db.expire_all()
        preserved = self.db.query(models.Alert).filter(models.Alert.id == "EVT-DEL-1").first()
        self.assertIsNotNone(preserved)
        self.assertIsNone(preserved.cam_id)
        out = alert_to_out(preserved)
        self.assertEqual(out.cam_id, "archived-camera")

    def test_weapon_cooldown_latch_suppresses_duplicate_alerts(self):
        from types import SimpleNamespace
        from app import models, rule_engine
        from app.weapon_verifier import WeaponVerificationStatus

        cam = models.Camera(id="cam-wpn-1", site_id="site-alpha", name="Gate W", location="South", online=True)
        self.db.add(cam)
        self.db.commit()

        fake_verifier = SimpleNamespace(
            process_detection=lambda **kwargs: SimpleNamespace(
                status=WeaponVerificationStatus.VERIFIED_AI,
                is_new_alert=False,
                mean_confidence=0.91,
                candidate_class="knife",
                supporting_detections=3,
                secondary_class=None,
                first_detected_at=1700000000.0,
            )
        )
        with patch.object(rule_engine, "get_weapon_verifier", return_value=fake_verifier):
            alert = rule_engine.evaluate_weapon_threat_sync(
                self.db,
                cam,
                {"class_name": "knife", "confidence": 0.91, "box": [10.0, 20.0, 30.0, 40.0]},
                track_id="#T-99",
            )
        self.assertIsNone(alert)

    def test_c2_mock_webhook_accepts_valid_hmac_and_rejects_anonymous(self):
        import json
        from types import SimpleNamespace
        from app import rule_engine
        from app.main import c2_mock_webhook

        payload = {"alert_id": "EVT-C2-1", "site_id": "site-alpha", "sev": "high"}
        valid_sig = rule_engine.sign_c2_payload(json.dumps(payload, sort_keys=True))

        ok_req = SimpleNamespace(headers={"x-ibvap-signature": valid_sig})
        res = c2_mock_webhook(ok_req, payload, db=self.db)
        self.assertEqual(res["status"], "received")
        self.assertEqual(res["authenticated_via"], "hmac")

        anon_req = SimpleNamespace(headers={})
        with self.assertRaises(HTTPException) as raised:
            c2_mock_webhook(anon_req, payload, db=self.db)
        self.assertEqual(raised.exception.status_code, 401)

    def test_ready_returns_200_when_online_edge_camera_registered(self):
        from fastapi import Response
        from app import models, model_registry
        from app.main import ready

        cam = models.Camera(id="cam-ready-1", site_id="site-alpha", name="Edge Cam", location="Gate", online=True)
        self.db.add(cam)
        self.db.commit()

        orig_loaded = model_registry.registry.is_loaded
        model_registry.registry.is_loaded = True
        try:
            res = Response()
            status = ready(response=res, db=self.db)
            self.assertTrue(status.ready)
            self.assertNotEqual(res.status_code, 503)
        finally:
            model_registry.registry.is_loaded = orig_loaded


if __name__ == "__main__":
    unittest.main()
