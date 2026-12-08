"""
Deployment readiness regression suite verifying:
- Virtual fence rule validation, unique ID creation, and toggle mutation
- Stream URL & C2 webhook SSRF/scheme validation
- Real RTSP onboarding probe rejecting invalid/unreachable streams instead of stub data
- Optional low-light LAB CLAHE preprocessing behavior
"""
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch
import cv2
import numpy as np
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app import models, schemas, video_stream, rule_engine
from app.main import (
    create_fence_rule,
    toggle_fence_rule,
    delete_fence_rule,
    create_camera,
    test_camera_onboarding,
)
from app.yolo_detector import preprocess_low_light_frame


class TestDeployReadiness(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine(
            "sqlite:///:memory:",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=cls.engine)
        cls.Session = sessionmaker(bind=cls.engine)

    def setUp(self):
        self.db = self.Session()
        if not self.db.query(models.Site).filter(models.Site.id == "site-alpha").first():
            self.db.add(models.Site(id="site-alpha", name="BOP Alpha", region="North", retention_days=90))
            self.db.commit()
        if not self.db.query(models.Camera).filter(models.Camera.id == "cam-test-1").first():
            self.db.add(
                models.Camera(
                    id="cam-test-1",
                    site_id="site-alpha",
                    name="Test Camera",
                    location="Sector 1",
                    online=True,
                    priority="High",
                    fps=15,
                    night=False,
                    scene="fence",
                    geo="29.5N 74.8E",
                    anchor={"left": 40, "top": 40, "w": 10, "h": 20},
                    rtsp_url="",
                )
            )
            self.db.commit()
        self.supervisor = {"sub": "sup1", "role": "supervisor", "site_ids": ["*"]}
        self.admin = {"sub": "adm1", "role": "admin", "site_ids": ["*"]}

    def tearDown(self):
        self.db.close()

    def test_fence_rule_create_toggle_and_validation(self):
        payload = schemas.FenceRuleCreate(
            camera_id="cam-test-1",
            name="North Wire",
            rule_type="tripwire",
            direction="bidirectional",
            coordinates=[[10.0, 68.0], [90.0, 68.0]],
            target_classes=["person", "car"],
            severity="high",
            enabled=True,
            cooldown_seconds=30,
        )
        created_1 = create_fence_rule(body=payload, db=self.db, user_payload=self.supervisor)
        created_2 = create_fence_rule(body=payload, db=self.db, user_payload=self.supervisor)
        self.assertNotEqual(created_1.id, created_2.id)
        self.assertTrue(created_1.enabled)

        toggled = toggle_fence_rule(rule_id=created_1.id, db=self.db, user_payload=self.supervisor)
        self.assertFalse(toggled.enabled)

        toggled_back = toggle_fence_rule(rule_id=created_1.id, db=self.db, user_payload=self.supervisor)
        self.assertTrue(toggled_back.enabled)

        delete_fence_rule(rule_id=created_1.id, db=self.db, user_payload=self.supervisor)
        delete_fence_rule(rule_id=created_2.id, db=self.db, user_payload=self.supervisor)

    def test_fence_rule_rejects_out_of_bounds_coordinates(self):
        bad_payload = schemas.FenceRuleCreate(
            camera_id="cam-test-1",
            name="Bad Rule",
            rule_type="tripwire",
            direction="bidirectional",
            coordinates=[[10.0, 150.0], [90.0, 70.0]],
            target_classes=["person"],
            severity="high",
            enabled=True,
            cooldown_seconds=30,
        )
        with self.assertRaises(HTTPException) as ctx:
            create_fence_rule(body=bad_payload, db=self.db, user_payload=self.supervisor)
        self.assertEqual(ctx.exception.status_code, 422)

    def test_ssrf_stream_and_c2_validators(self):
        self.assertEqual(
            video_stream.validate_stream_source_url("rtsp://cam.bop.local:554/stream1"),
            "rtsp://cam.bop.local:554/stream1",
        )
        for unsafe in (
            "file:///etc/passwd",
            "ftp://example.com/feed",
            "http://169.254.169.254/latest/meta-data/",
            "http://metadata.google.internal/computeMetadata/v1/",
        ):
            with self.assertRaises(ValueError):
                video_stream.validate_stream_source_url(unsafe)

        with patch.dict(os.environ, {"IBVAP_BLOCK_PRIVATE_RTSP": "true"}):
            with self.assertRaises(ValueError):
                video_stream.validate_stream_source_url("rtsp://192.168.1.50:554/live")

        self.assertEqual(
            rule_engine.validate_c2_webhook_url("http://127.0.0.1:9876/api/c2/mock-webhook"),
            "http://127.0.0.1:9876/api/c2/mock-webhook",
        )
        with self.assertRaises(ValueError):
            rule_engine.validate_c2_webhook_url("http://169.254.169.254/latest/meta-data/")

    def test_camera_create_and_onboard_probe_reject_unsafe_or_unreachable(self):
        unsafe_cam = schemas.CameraCreate(
            id="cam-unsafe",
            name="Unsafe Node",
            location="Sector X",
            rtsp_url="http://169.254.169.254/latest/meta-data/",
        )
        with self.assertRaises(HTTPException) as ctx_create:
            create_camera(body=unsafe_cam, db=self.db, user_payload=self.admin)
        self.assertEqual(ctx_create.exception.status_code, 422)

        with self.assertRaises(HTTPException) as ctx_probe_unsafe:
            test_camera_onboarding(site_id="site-alpha", body=unsafe_cam, db=self.db, user_payload=self.admin)
        self.assertEqual(ctx_probe_unsafe.exception.status_code, 422)

        unreachable_cam = schemas.CameraCreate(
            id="cam-unreach",
            name="Unreachable RTSP",
            location="Sector Y",
            rtsp_url="rtsp://127.0.0.1:59999/dead",
        )
        with patch.object(
            video_stream,
            "probe_rtsp_stream",
            return_value={
                "reachability": False,
                "detected_resolution": None,
                "measured_fps": None,
                "codec": None,
                "ready_for_activation": False,
                "error": "Unable to open stream endpoint",
            },
        ):
            with self.assertRaises(HTTPException) as ctx_unreach:
                test_camera_onboarding(site_id="site-alpha", body=unreachable_cam, db=self.db, user_payload=self.admin)
            self.assertEqual(ctx_unreach.exception.status_code, 502)

    def test_low_light_clahe_only_runs_on_dark_frames(self):
        dark_frame = np.full((64, 64, 3), 18, dtype=np.uint8)
        dark_frame[20:44, 20:44] = 40
        enhanced, applied_dark = preprocess_low_light_frame(dark_frame, force=False)
        self.assertTrue(applied_dark)
        self.assertEqual(enhanced.shape, dark_frame.shape)

        bright_frame = np.full((64, 64, 3), 160, dtype=np.uint8)
        same, applied_bright = preprocess_low_light_frame(bright_frame, force=False)
        self.assertFalse(applied_bright)
        self.assertTrue(np.array_equal(same, bright_frame))

    def test_accuracy_evaluator_negative_stress_zero_false_positives(self):
        from scripts.evaluate_accuracy import run_builtin_low_light_stress
        from app.yolo_detector import YOLODetector

        detector = YOLODetector(conf_thresh=0.35)
        self.assertTrue(detector.is_loaded)
        report = run_builtin_low_light_stress(detector)
        self.assertEqual(report["raw"]["fp"], 0)
        self.assertEqual(report["clahe"]["fp"], 0)
        self.assertGreater(report["clahe_contrast_std"], report["raw_contrast_std"])

    def test_detector_respects_custom_model_path_env(self):
        from app.yolo_detector import YOLODetector

        with patch.dict(os.environ, {"IBVAP_DETECTOR_MODEL_PATH": "/nonexistent/custom_model.onnx"}):
            det = YOLODetector()
            self.assertFalse(det.is_loaded)
            self.assertEqual(det.model_path, "/nonexistent/custom_model.onnx")

    def test_process_single_frame_night_clahe_integration(self):
        dark_img = np.full((128, 128, 3), 20, dtype=np.uint8)
        ok, buf = cv2.imencode(".jpg", dark_img)
        self.assertTrue(ok)
        cam = self.db.query(models.Camera).filter(models.Camera.id == "cam-test-1").first()
        cam.night = True
        self.db.commit()
        try:
            res = video_stream.process_single_frame("cam-test-1", buf.tobytes(), self.db, cam)
            self.assertTrue(res["low_light_applied"])
        finally:
            cam.night = False
            self.db.commit()

    def test_camera_onboarding_real_http_mjpeg_probe(self):
        frame = np.full((360, 640, 3), 90, dtype=np.uint8)
        ok, buf = cv2.imencode(".jpg", frame)
        self.assertTrue(ok)
        jpg_bytes = buf.tobytes()

        class _StreamHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
                self.end_headers()
                for _ in range(5):
                    self.wfile.write(
                        b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                        + str(len(jpg_bytes)).encode("ascii")
                        + b"\r\n\r\n"
                        + jpg_bytes
                        + b"\r\n"
                    )

            def log_message(self, format, *args):
                return

        server = HTTPServer(("127.0.0.1", 0), _StreamHandler)
        port = server.server_address[1]
        srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
        srv_thread.start()
        try:
            with patch.dict(os.environ, {"no_proxy": "127.0.0.1,localhost", "NO_PROXY": "127.0.0.1,localhost"}):
                body = schemas.CameraCreate(
                    id="cam-live-probe",
                    name="Live Loopback Probe",
                    location="Test Bench",
                    rtsp_url=f"http://127.0.0.1:{port}/mjpeg",
                )
                res = test_camera_onboarding(
                    site_id="site-alpha",
                    body=body,
                    db=self.db,
                    user_payload=self.admin,
                )
            self.assertEqual(res["status"], "passed")
            self.assertTrue(res["reachability"])
            self.assertEqual(res["detected_resolution"], "640x360")
            self.assertGreater(res["measured_fps"], 0.0)
            self.assertTrue(res["ready_for_activation"])
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
