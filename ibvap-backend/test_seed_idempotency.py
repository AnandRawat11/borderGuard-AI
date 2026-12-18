"""Regression tests for parent-first, idempotent database seeding with strict FK enforcement."""
import os
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app import models, seed


def _make_fk_enforced_session():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _enable_fk(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    return sessionmaker(autocommit=False, autoflush=False, bind=engine)


class TestSeedIdempotencyAndFKIntegrity(unittest.TestCase):
    def test_fresh_database_initialization_with_fk_enabled(self):
        Session = _make_fk_enforced_session()
        db = Session()
        try:
            with patch.dict(os.environ, {"IBVAP_ENV": "production", "IBVAP_SEED_DEMO_ALERTS": "false"}):
                seed.run_seed(db)

            self.assertEqual(db.query(models.Site).count(), len(seed.INITIAL_SITES))
            self.assertEqual(db.query(models.Camera).count(), len(seed.INITIAL_CAMS))
            self.assertEqual(db.query(models.FenceRule).count(), len(seed.INITIAL_FENCE_RULES))
            self.assertEqual(db.query(models.Alert).count(), 0)
        finally:
            db.close()

    def test_partial_database_missing_cam2_and_empty_fence_rules(self):
        """Reproduces Render Postgres crash: cam-1 exists, cam-2 missing, fence_rules empty."""
        Session = _make_fk_enforced_session()
        db = Session()
        try:
            db.add(models.Site(
                id="site-alpha",
                name="Custom Alpha Name",
                region="Northern Frontier",
                timezone="UTC",
                retention_days=90,
            ))
            db.flush()
            db.add(models.Camera(
                id="cam-1",
                site_id="site-alpha",
                name="Existing Custom CAM-01",
                location="Existing Sector",
                online=True,
                priority="High",
            ))
            db.add(models.Camera(
                id="cam-2",
                site_id="site-alpha",
                name="CAM-02 · Perimeter Fixture Stream",
                location="Perimeter Sector",
                online=True,
                priority="High",
                rtsp_url="",
            ))
            db.add(models.Camera(
                id="cam-custom-99",
                site_id="site-alpha",
                name="User RTSP Cam",
                location="West Gate",
                online=True,
                priority="Medium",
                rtsp_url="rtsp://10.0.0.99/stream1",
            ))
            db.commit()

            with patch.dict(os.environ, {"IBVAP_ENV": "production", "IBVAP_SEED_DEMO_ALERTS": "false"}):
                seed.run_seed(db)

            # Legacy dummy cam-2 removed while custom cameras & site-bravo preserved
            cams = {c.id: c for c in db.query(models.Camera).all()}
            self.assertIn("cam-1", cams)
            self.assertNotIn("cam-2", cams)
            self.assertIn("cam-custom-99", cams)
            # Existing custom data preserved untouched
            self.assertEqual(cams["cam-1"].name, "Existing Custom CAM-01")
            alpha = db.get(models.Site, "site-alpha")
            self.assertEqual(alpha.name, "Custom Alpha Name")

            rules = {r.id: r for r in db.query(models.FenceRule).all()}
            self.assertEqual(set(rules.keys()), {r["id"] for r in seed.INITIAL_FENCE_RULES})
            self.assertNotIn("rule-cam1-01", rules)
        finally:
            db.close()

    def test_legacy_seeded_cam1_tripwire_is_disabled_on_upgrade(self):
        Session = _make_fk_enforced_session()
        db = Session()
        try:
            db.add(models.Site(id="site-alpha", name="Alpha", region="North", timezone="UTC", retention_days=90))
            db.flush()
            db.add(models.Camera(id="cam-1", site_id="site-alpha", name="CAM-01", location="Laptop", online=True, priority="High"))
            db.flush()
            db.add(models.FenceRule(
                id="rule-cam1-01",
                site_id="site-alpha",
                camera_id="cam-1",
                name="North Fence Tripwire",
                rule_type="tripwire",
                direction="bidirectional",
                coordinates=[[10.0, 70.0], [90.0, 70.0]],
                target_classes=["person"],
                severity="high",
                enabled=True,
                cooldown_seconds=10,
            ))
            db.add(models.FenceRule(
                id="rule-cam1-custom",
                site_id="site-alpha",
                camera_id="cam-1",
                name="Custom User Fence",
                rule_type="tripwire",
                direction="bidirectional",
                coordinates=[[10.0, 80.0], [90.0, 20.0]],
                target_classes=["person"],
                severity="high",
                enabled=True,
                cooldown_seconds=15,
            ))
            db.commit()

            with patch.dict(os.environ, {"IBVAP_ENV": "production", "IBVAP_SEED_DEMO_ALERTS": "false"}):
                seed.run_seed(db)

            legacy = db.get(models.FenceRule, "rule-cam1-01")
            custom = db.get(models.FenceRule, "rule-cam1-custom")
            self.assertIsNotNone(legacy)
            self.assertFalse(legacy.enabled)
            self.assertTrue(custom.enabled)
        finally:
            db.close()

    def test_repeated_seed_runs_are_idempotent(self):
        Session = _make_fk_enforced_session()
        db = Session()
        try:
            with patch.dict(os.environ, {"IBVAP_ENV": "development", "IBVAP_SEED_DEMO_ALERTS": "true", "IBVAP_SEED_DEMO_USERS": "true"}):
                seed.run_seed(db)
                seed.run_seed(db)
                seed.run_seed(db)

            self.assertEqual(db.query(models.Site).count(), len(seed.INITIAL_SITES))
            self.assertEqual(db.query(models.Camera).count(), len(seed.INITIAL_CAMS))
            self.assertEqual(db.query(models.FenceRule).count(), len(seed.INITIAL_FENCE_RULES))
            self.assertEqual(db.query(models.Alert).count(), len(seed.INITIAL_ALERTS))
            self.assertEqual(db.query(models.LedgerRecord).count(), len(seed.INITIAL_ALERTS))
            self.assertEqual(db.query(models.User).count(), len(seed.DEMO_USERS))
        finally:
            db.close()

    def test_seed_rolls_back_and_logs_on_failure(self):
        Session = _make_fk_enforced_session()
        db = Session()
        try:
            with patch.object(db, "flush", side_effect=RuntimeError("simulated db error")):
                with patch.object(db, "rollback", wraps=db.rollback) as rollback_spy:
                    with self.assertRaises(RuntimeError):
                        seed.run_seed(db)
                    self.assertTrue(rollback_spy.called)
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
