"""
Seeds the DB with realistic starting data, multi-site tenancy, virtual fence rules, and users.
All seeded alerts are tagged with `provenance='simulation'` per PRD v2.0 FR-4.8
so operators can filter real detector alerts from simulation benchmarks.
"""
from datetime import datetime, timedelta
import logging
import os
from sqlalchemy.orm import Session

from . import models
from .security import hash_password, encrypt_field
from .ledger import append_to_ledger

logger = logging.getLogger("ibvap.seed")

INITIAL_SITES = [
    dict(id="site-alpha", name="Sector North BOP Alpha", region="Northern Frontier", timezone="UTC", retention_days=90),
    dict(id="site-bravo", name="Sector North BOP Bravo", region="Northern Frontier", timezone="UTC", retention_days=90),
]

INITIAL_CAMS = [
    dict(id="cam-1", site_id="site-alpha", name="CAM-01 · Live Camera Feed", location="BOP Alpha — Tactical Sentry",
         online=True, priority="High", fps=15, night=False, scene="fence",
         geo="29.5481°N 74.8763°E", anchor={"left": 44, "top": 46, "w": 12, "h": 26},
         rtsp_url=""),
    dict(id="cam-2", site_id="site-alpha", name="CAM-02 · Perimeter Fixture Stream", location="Perimeter Sector — Fixture Ingest",
         online=True, priority="High", fps=12, night=False, scene="gate",
         geo="29.5502°N 74.8791°E", anchor={"left": 41, "top": 52, "w": 18, "h": 24},
         rtsp_url=""),
]

INITIAL_FENCE_RULES = [
    dict(id="rule-cam2-01", site_id="site-alpha", camera_id="cam-2", name="Gate Entry Zone",
         rule_type="polygon_zone", direction="entry",
         coordinates=[[20.0, 40.0], [80.0, 40.0], [85.0, 90.0], [15.0, 90.0]],
         target_classes=["person", "car", "truck"],
         severity="high", enabled=True, cooldown_seconds=15),
]

TYPE_SEV = {
    "intrusion": "high", "watchlist": "high", "anpr": "med",
    "loiter": "med", "night": "low", "weapon": "high",
}

INITIAL_ALERTS = [
    ("intrusion", "cam-1", 3, "Person crossed north fence line", False, "open"),
    ("watchlist", "cam-2", 9, "Match: Watchlist ID WL-014 (Person of Interest)", False, "open"),
    ("anpr", "cam-2", 14, "Plate PB-11-AK-4471 — flagged vehicle list", False, "open"),
    ("loiter", "cam-2", 21, "Individual stationary 4m+ near border road", True, "acknowledged"),
    ("night", "cam-1", 27, "Movement detected in low-light conditions", True, "resolved"),
    ("intrusion", "cam-2", 35, "Vehicle crossed approach-road boundary", True, "resolved"),
    ("watchlist", "cam-1", 48, "Match: Watchlist ID WL-009 (Person of Interest)", True, "resolved"),
    ("anpr", "cam-2", 55, "Plate RJ-06-CT-1183 — flagged vehicle list", True, "resolved"),
    ("loiter", "cam-2", 72, "Individual stationary 5m+ near gate", True, "resolved"),
    ("night", "cam-1", 95, "Movement detected in low-light conditions", True, "resolved"),
    ("intrusion", "cam-2", 130, "Person crossed gate-road boundary", True, "resolved"),
    ("anpr", "cam-1", 160, "Plate HR-26-BQ-7742 — flagged vehicle list", True, "resolved"),
]

DEMO_USERS = [
    ("admin", os.getenv("IBVAP_DEMO_ADMIN_PASSWORD") or "admin123", "admin"),
    ("supervisor", os.getenv("IBVAP_DEMO_SUPERVISOR_PASSWORD") or "supervisor123", "supervisor"),
    ("operator", os.getenv("IBVAP_DEMO_OPERATOR_PASSWORD") or "operator123", "operator"),
]


def run_seed(db: Session):
    """Idempotently seed parent-first baseline records (sites -> cameras -> fence_rules).

    Checks each record by primary key rather than table row count so partially
    populated databases (e.g. a site or camera exists while another default
    camera is missing) never cause ForeignKeyViolation errors on dependent rows.
    """
    try:
        # 1. Parent sites must exist and be flushed before cameras or rules.
        existing_site_ids = {row[0] for row in db.query(models.Site.id).all()}
        for s in INITIAL_SITES:
            if s["id"] not in existing_site_ids:
                db.add(models.Site(**s))
                existing_site_ids.add(s["id"])
        db.flush()

        # 2. Cameras depend on sites and must be flushed before fence_rules or alerts.
        existing_cam_ids = {row[0] for row in db.query(models.Camera.id).all()}
        for c in INITIAL_CAMS:
            if c["id"] not in existing_cam_ids:
                site_id = c.get("site_id", "site-alpha")
                if site_id not in existing_site_ids:
                    logger.warning(
                        "Skipping seed camera '%s': parent site '%s' missing.",
                        c["id"],
                        site_id,
                    )
                    continue
                db.add(models.Camera(**c))
                existing_cam_ids.add(c["id"])
        db.flush()

        # 3. Fence rules depend on both sites and cameras.
        # Disable legacy auto-seeded cam-1 webcam tripwire if present from an earlier deploy
        # so the local/laptop webcam doesn't show an unwanted perimeter line unless configured by user.
        legacy_webcam_rule = (
            db.query(models.FenceRule)
            .filter(
                models.FenceRule.id == "rule-cam1-01",
                models.FenceRule.camera_id == "cam-1",
                models.FenceRule.name == "North Fence Tripwire",
                models.FenceRule.enabled == True,
            )
            .first()
        )
        if legacy_webcam_rule:
            legacy_webcam_rule.enabled = False

        existing_rule_ids = {row[0] for row in db.query(models.FenceRule.id).all()}
        for r in INITIAL_FENCE_RULES:
            if r["id"] not in existing_rule_ids:
                site_id = r.get("site_id", "site-alpha")
                camera_id = r["camera_id"]
                if site_id not in existing_site_ids or camera_id not in existing_cam_ids:
                    logger.warning(
                        "Skipping seed fence rule '%s': parent site '%s' or camera '%s' missing.",
                        r["id"],
                        site_id,
                        camera_id,
                    )
                    continue
                db.add(models.FenceRule(**r))
                existing_rule_ids.add(r["id"])
        db.flush()

        # 4. Demo users (non-production only, idempotent by username).
        seed_demo_users = (
            os.getenv("IBVAP_SEED_DEMO_USERS", "true").lower() == "true"
            and os.getenv("IBVAP_ENV", "development").lower() != "production"
        )
        if seed_demo_users:
            existing_users = {u.username.lower(): u for u in db.query(models.User).all()}
            for username, password, role in DEMO_USERS:
                existing = existing_users.get(username.lower())
                if not existing:
                    db.add(models.User(
                        username=username,
                        email=f"{username}@borderguard.local",
                        hashed_password=hash_password(password),
                        role=role,
                    ))
                elif not getattr(existing, "email", None):
                    existing.email = f"{username}@borderguard.local"

        db.commit()

        # 5. Optional simulation alerts (depend on sites & cameras; ledger appends per alert).
        seed_demo_alerts = os.getenv("IBVAP_SEED_DEMO_ALERTS", "false").lower() == "true"
        if seed_demo_alerts:
            existing_alert_ids = {row[0] for row in db.query(models.Alert.id).all()}
            cams_by_id = {c["id"]: c for c in INITIAL_CAMS}
            for seq, (type_, cam_id, mins_ago, detail, reviewed, state) in enumerate(INITIAL_ALERTS, start=1):
                alert_id = f"EVT-{seq:04d}"
                if alert_id in existing_alert_ids:
                    continue
                cam = cams_by_id.get(cam_id)
                site_id = (cam or {}).get("site_id", "site-alpha")
                if not cam or cam_id not in existing_cam_ids or site_id not in existing_site_ids:
                    logger.warning(
                        "Skipping seed alert '%s': parent site '%s' or camera '%s' missing.",
                        alert_id,
                        site_id,
                        cam_id,
                    )
                    continue
                alert_ts = datetime.utcnow() - timedelta(minutes=mins_ago)
                alert = models.Alert(
                    id=alert_id,
                    site_id=site_id,
                    type=type_,
                    sev=TYPE_SEV[type_],
                    cam_id=cam_id,
                    cam_name=cam["name"],
                    location=cam["location"],
                    confidence=80 + (seq * 3) % 20,
                    track_id=f"#{100 + seq * 7}",
                    detail_enc=encrypt_field(detail),
                    reviewed=reviewed,
                    state=state,
                    provenance="simulation",
                    model_version="8.2.0",
                    rule_id=f"rule-{cam_id}-01",
                    rule_version="1.0",
                    source_frame_time=alert_ts,
                    ts=alert_ts,
                    snapshot_enc=None,
                )
                db.add(alert)
                db.flush()
                db.commit()
                db.refresh(alert)
                append_to_ledger(db, alert)
                existing_alert_ids.add(alert_id)
    except Exception as exc:
        db.rollback()
        logger.exception("Database seeding failed; transaction rolled back: %s", exc)
        raise
