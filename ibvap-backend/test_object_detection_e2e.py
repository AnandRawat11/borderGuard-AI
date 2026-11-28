"""
End-to-end verification tests for IBVAP Object Detection pipeline:
- Vectorized YOLOv5 / YOLOv8 post-processing parity & weapon thresholding
- VideoCaptureWorker serialized detections + track ID binding + FPS pacing
- /api/cameras/{cam_id}/detections endpoint & site scoping
- process_single_frame track_id inclusion
- evaluate_weapon_threat_sync recommendation enrichment (no AttributeError)
"""
import os
import time
import unittest
from unittest.mock import MagicMock

import cv2
import numpy as np
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import models, rule_engine, schemas, video_stream
from app.database import Base
from app.main import get_camera_detections_endpoint
from app.yolo_detector import YOLODetector


class TestObjectDetectionPipeline(unittest.TestCase):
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
        rule_engine.reset_cooldown_caches()
        video_stream._standalone_trackers.clear()

    def tearDown(self):
        self.db.close()
        rule_engine.reset_cooldown_caches()
        video_stream._standalone_trackers.clear()

    def test_vectorized_yolov8_format_and_weapon_threshold(self):
        det = YOLODetector(model_path="/nonexistent/model.onnx", conf_thresh=0.25)
        mock_session = MagicMock()
        mock_input = MagicMock()
        mock_input.name = "images"
        mock_input.type = "tensor(float32)"
        mock_session.get_inputs.return_value = [mock_input]

        # YOLOv8 format [1, 84, 8400] with 1 person (0.75) and 1 knife (0.21 -> weapon thresh 0.20)
        raw_out = np.zeros((1, 84, 8400), dtype=np.float32)
        # Anchor 0: person (class 0)
        raw_out[0, 0, 0] = 320.0
        raw_out[0, 1, 0] = 320.0
        raw_out[0, 2, 0] = 80.0
        raw_out[0, 3, 0] = 160.0
        raw_out[0, 4 + 0, 0] = 0.75
        # Anchor 1: knife (class 43) at 0.21
        raw_out[0, 0, 1] = 100.0
        raw_out[0, 1, 1] = 100.0
        raw_out[0, 2, 1] = 40.0
        raw_out[0, 3, 1] = 40.0
        raw_out[0, 4 + 43, 1] = 0.21
        # Anchor 2: bottle (class 39) at 0.21 (< 0.25 -> must be filtered out)
        raw_out[0, 0, 2] = 500.0
        raw_out[0, 1, 2] = 500.0
        raw_out[0, 2, 2] = 30.0
        raw_out[0, 3, 2] = 50.0
        raw_out[0, 4 + 39, 2] = 0.21

        mock_session.run.return_value = [raw_out]
        det.session = mock_session
        det.is_loaded = True

        frame = np.zeros((360, 640, 3), dtype=np.uint8)
        results = det.detect(frame)
        classes = {r["class_name"]: r for r in results}
        self.assertIn("person", classes)
        self.assertIn("knife", classes)
        self.assertNotIn("bottle", classes)
        self.assertAlmostEqual(classes["knife"]["confidence"], 0.21, places=2)

    def test_worker_serialized_detections_and_endpoint(self):
        cam = models.Camera(
            id="cam-det-api",
            site_id="site-alpha",
            name="CAM Det Test",
            location="Sector Alpha",
            online=True,
        )
        if not self.db.query(models.Camera).filter(models.Camera.id == "cam-det-api").first():
            self.db.add(cam)
            self.db.commit()

        worker = video_stream.VideoCaptureWorker("cam-det-api", "rtsp://127.0.0.1:554/none", max_queue_size=5)
        video_stream.workers["cam-det-api"] = worker
        try:
            tracks = worker.tracker.update([
                {"box": [25.0, 30.0, 15.0, 35.0], "class_name": "person", "confidence": 0.91, "provenance": "detector"}
            ])
            worker.last_tracks = tracks
            worker.last_updated_at = time.time()

            res = get_camera_detections_endpoint(
                "cam-det-api",
                db=self.db,
                user_payload={"sub": "op1", "role": "operator", "site_ids": ["site-alpha"]},
            )
            self.assertEqual(res["camId"], "cam-det-api")
            self.assertEqual(len(res["detections"]), 1)
            d = res["detections"][0]
            self.assertEqual(d["class"], "person")
            self.assertTrue(d["trackId"].startswith("#"))
            self.assertIn("#", d["label"])
            self.assertAlmostEqual(d["left"], 25.0, places=1)

            # Site isolation enforced
            with self.assertRaises(HTTPException) as ctx:
                get_camera_detections_endpoint(
                    "cam-det-api",
                    db=self.db,
                    user_payload={"sub": "op2", "role": "operator", "site_ids": ["site-bravo"]},
                )
            self.assertEqual(ctx.exception.status_code, 403)
        finally:
            video_stream.workers.pop("cam-det-api", None)

    def test_process_single_frame_includes_track_id_and_schema_validates(self):
        cam = models.Camera(
            id="cam-psf-trk",
            site_id="site-alpha",
            name="PSF Track Cam",
            location="Gate",
            online=True,
        )
        if not self.db.query(models.Camera).filter(models.Camera.id == "cam-psf-trk").first():
            self.db.add(cam)
            self.db.commit()

        img = np.full((360, 640, 3), 90, dtype=np.uint8)
        img[:, ::2] = 130
        ok, enc = cv2.imencode(".jpg", img)
        self.assertTrue(ok)

        mock_det = MagicMock()
        mock_det.is_loaded = True
        mock_det.detect.return_value = [
            {
                "class_name": "person",
                "confidence": 0.89,
                "box": [192, 108, 256, 252],
                "box_px": [192, 108, 64, 144],
                "provenance": "detector",
            }
        ]
        orig = video_stream.get_detector_instance
        video_stream.get_detector_instance = lambda: mock_det
        try:
            res = video_stream.process_single_frame("cam-psf-trk", enc.tobytes(), self.db, cam)
            out = schemas.SingleFrameAnalysisOut(**res)
            self.assertEqual(out.num_detections, 1)
            self.assertIsNotNone(out.detections[0].track_id)
            self.assertTrue(out.detections[0].track_id.startswith("#"))
        finally:
            video_stream.get_detector_instance = orig

    def test_weapon_threat_alert_generates_recommendation_cleanly(self):
        cam = models.Camera(
            id="cam-wpn-rec",
            site_id="site-alpha",
            name="Weapon Rec Cam",
            location="Gate 1",
            online=True,
        )
        if not self.db.query(models.Camera).filter(models.Camera.id == "cam-wpn-rec").first():
            self.db.add(cam)
            self.db.commit()

        from unittest.mock import patch
        from app.weapon_verifier import TemporalWeaponVerifier
        verifier = TemporalWeaponVerifier(min_detections=2, min_confidence=0.60, window_seconds=5.0)
        with patch("app.rule_engine.get_weapon_verifier", return_value=verifier):
            frame_bytes = b"fake-jpeg-payload-bytes"
            # Hit 1 -> potential (None)
            a1 = rule_engine.evaluate_weapon_threat_sync(
                self.db, cam, {"class_name": "knife", "confidence": 0.78, "box": [40, 40, 10, 10]}, track_id="#W1", frame_bytes=frame_bytes
            )
            self.assertIsNone(a1)
            # Hit 2 -> verified_ai alert + tactical recommendation created
            a2 = rule_engine.evaluate_weapon_threat_sync(
                self.db, cam, {"class_name": "knife", "confidence": 0.82, "box": [41, 40, 10, 10]}, track_id="#W1", frame_bytes=frame_bytes
            )
            self.assertIsNotNone(a2)
            self.assertEqual(a2.type, "weapon")
            rec = self.db.query(models.Recommendation).filter(models.Recommendation.alert_id == a2.id).first()
            self.assertIsNotNone(rec, "Weapon alert must create tactical recommendation without error")


if __name__ == "__main__":
    unittest.main()
