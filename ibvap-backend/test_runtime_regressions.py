"""Regression checks for lazy inference, stream ownership and data isolation."""
import asyncio
import os
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app import ledger, main, models, security, seed, video_stream as video
from app.database import Base
from app.ws_manager import ConnectionManager


class TestRuntime(unittest.TestCase):
    def test_analysis_only_does_not_update_camera_or_create_tamper_alert(self):
        import cv2
        import numpy as np
        frame = cv2.imencode(".jpg", np.zeros((64, 64, 3), dtype=np.uint8))[1].tobytes()
        detector = MagicMock(is_loaded=True)
        detector.detect.return_value = []
        with patch.object(video, "_standalone_trackers", {}), patch.object(
            video, "get_detector_instance", return_value=detector
        ), patch("app.rule_engine.create_tamper_alert_sync") as alert:
            result = video.process_single_frame("cam-2", frame, MagicMock(), MagicMock(), stateless=True)
            detector.detect.assert_called_once()
            self.assertFalse(result["alert_triggered"])
            self.assertFalse(video._standalone_trackers)
            alert.assert_not_called()

    def test_health_checks_and_idle_poll_never_construct_a_detector(self):
        db = MagicMock()
        db.query.return_value.filter.return_value.count.return_value = 1
        with patch.object(video, "_standalone_detector", None), patch.object(video, "YOLODetector") as ctor:
            self.assertEqual(main.health().status, "ok")
            self.assertFalse(main.ready(Response(), db).model_loaded)
            self.assertFalse(video.get_camera_detections("idle")["detectorAvailable"])
            video.VideoCaptureWorker("offline", "rtsp://localhost/offline")
            ctor.assert_not_called()

    def test_first_inference_is_singleton_under_contention(self):
        def slow_load():
            time.sleep(0.02)
            return object()

        with patch.object(video, "_standalone_detector", None), patch.object(video, "YOLODetector", side_effect=slow_load) as ctor:
            with ThreadPoolExecutor(8) as pool:
                detectors = list(pool.map(lambda _: video.get_detector_instance(), range(16)))
            self.assertEqual(ctor.call_count, 1)
            self.assertEqual(len({id(d) for d in detectors}), 1)

    def test_two_viewers_share_capture_and_idle_reaper_waits_for_disconnect(self):
        async def exercise(worker):
            one, two = video.stream_mjpeg("shared"), video.stream_mjpeg("shared")
            worker.last_frame_bytes = b"jpeg"
            self.assertEqual(await anext(one), await anext(two))
            self.assertEqual(worker.viewers, 2)
            await one.aclose()
            worker.last_view = time.monotonic() - 4000
            video.reap_idle_workers()
            self.assertTrue(worker.running)
            await two.aclose()
            self.assertEqual(worker.viewers, 0)
            worker.last_view = time.monotonic() - 4000
            video.reap_idle_workers()
            self.assertFalse(worker.running)
            self.assertNotIn("shared", video.workers)

        def start(worker):
            time.sleep(0.01)
            worker.running = True

        with patch.object(video, "workers", {}), patch.object(video.VideoCaptureWorker, "start", autospec=True, side_effect=start) as launches:
            with ThreadPoolExecutor(8) as pool:
                workers = list(pool.map(lambda _: video.get_or_create_worker("shared", "fixture.mp4"), range(12)))
            self.assertEqual(launches.call_count, 1)
            asyncio.run(exercise(workers[0]))

    def test_on_demand_profile_bounds_queue_and_discards_stale_frames(self):
        with patch.object(video, "LOW_MEMORY", True), patch.dict(os.environ, IBVAP_CAPTURE_QUEUE_MAXSIZE="invalid"):
            worker = video.VideoCaptureWorker("queue", "fixture.mp4")
            self.assertEqual(worker.queue.maxsize, 1)
            worker.queue.push(b"old")
            worker.queue.push(b"new")
            self.assertEqual(worker.queue.pop()[0], b"new")
            self.assertEqual(worker.queue.dropped_frames, 1)

    def test_media_grant_never_outlives_login(self):
        end = int(time.time()) + 10
        payload = {"sub": "local", "exp": end, "role": "operator", "site_ids": ["site-alpha"]}
        grant = security.create_browser_grant(payload, "camera_stream", "cam-1")
        self.assertEqual(security.validate_browser_grant(grant, "camera_stream", "cam-1")["exp"], end)

    def test_production_registration_is_opt_in(self):
        with patch.object(security, "ENV", "production"), patch.dict(os.environ, IBVAP_ALLOW_REGISTRATION="false"):
            with self.assertRaises(HTTPException) as caught:
                main.register(MagicMock(), MagicMock())
            self.assertEqual(caught.exception.status_code, 403)

    def test_telemetry_fails_closed_and_summary_omits_snapshot(self):
        async def exercise():
            manager = ConnectionManager()
            ws = AsyncMock()
            await manager.connect(ws, ["site-alpha"])
            await manager.broadcast_telemetry({"worker_telemetry": {"unknown": {"fps": 12}}}, camera_sites={})
            self.assertNotIn("unknown", ws.send_text.call_args.args[0])
            await manager.broadcast_alert({"siteId": "site-alpha", "snapshot": "private-image"})
            self.assertNotIn("private-image", ws.send_text.call_args.args[0])
            await manager.connect(ws, [])
            await manager.broadcast_alert({"siteId": "site-alpha"})
            self.assertEqual(ws.send_text.await_count, 2)
            manager.disconnect(ws)
            self.assertFalse(manager.active)
        asyncio.run(exercise())


class TestPersistence(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        event.listen(self.engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
        Base.metadata.create_all(self.engine)
        self.db = sessionmaker(bind=self.engine, autoflush=False)()
        self.addCleanup(self.engine.dispose)
        self.addCleanup(self.db.close)
        with patch.dict(os.environ, IBVAP_SEED_DEMO_USERS="false", IBVAP_SEED_DEMO_ALERTS="false"):
            seed.run_seed(self.db)
        self.db.add(models.Camera(
            id="cam-2",
            site_id="site-alpha",
            name="Test RTSP Cam",
            location="Gate",
            online=True,
            priority="High",
            rtsp_url="rtsp://127.0.0.1/test",
        ))
        self.db.commit()
        self.user = {"sub": "qa", "role": "admin", "site_ids": ["*"]}

    def test_seed_never_attaches_a_rule_to_a_camera_moved_to_another_site(self):
        self.db.query(models.FenceRule).filter_by(camera_id="cam-2").delete()
        self.db.get(models.Camera, "cam-2").site_id = "site-bravo"
        self.db.commit()
        with patch.dict(os.environ, IBVAP_SEED_DEMO_USERS="false", IBVAP_SEED_DEMO_ALERTS="false"):
            seed.run_seed(self.db)
        self.assertEqual(self.db.get(models.Camera, "cam-2").site_id, "site-bravo")
        self.assertEqual(self.db.query(models.FenceRule).filter_by(camera_id="cam-2").count(), 0)

    def test_summary_skips_encrypted_payload_but_individual_evidence_still_loads(self):
        body = main.schemas.AlertCreate(type="intrusion", cam_id="cam-2", detail="Test fixture",
                                        provenance="simulation", confidence=0, snapshot="fixture")
        created = asyncio.run(main.create_alert(body, self.db, self.user))
        self.db.expunge_all()
        statements = []
        event.listen(self.engine, "before_cursor_execute", lambda conn, cursor, sql, *args: statements.append(sql))
        alerts = main.list_alerts(site_id=None, cam_id=None, limit=100, offset=0, db=self.db,
                                  user_payload=self.user, include_snapshots=False)
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0].confidence, 0)
        self.assertIsNone(alerts[0].snapshot)
        self.assertNotIn("snapshot_enc", " ".join(statements))
        self.assertEqual(main.get_alert_evidence(created.id, self.db, self.user).snapshot, "fixture")

    def test_camera_archive_preserves_ledger_hash(self):
        self.db.add(models.Camera(id="archive-test", site_id="site-alpha", name="Fixture", location="Test"))
        self.db.flush()
        alert = models.Alert(id="archive-event", site_id="site-alpha", cam_id="archive-test",
                             type="intrusion", sev="low", provenance="simulation")
        self.db.add(alert)
        self.db.flush()
        ledger.append_to_ledger(self.db, alert)
        main.delete_camera("archive-test", self.db, self.user)
        self.assertIsNone(self.db.get(models.Alert, "archive-event").cam_id)
        self.assertTrue(ledger.verify_chain(self.db).intact)
