"""
Seeds the DB with realistic starting data, multi-site tenancy, virtual fence rules, and users.
All seeded alerts are tagged with `provenance='simulation'` per PRD v2.0 FR-4.8
so operators can filter real detector alerts from simulation benchmarks.
"""
from datetime import datetime, timedelta
import logging
import os
from sqlalchemy.orm import Session
from sqlalchemy import func, text

from . import models
from .security import hash_password, encrypt_field
from .ledger import append_to_ledger

logger = logging.getLogger("ibvap.seed")

INITIAL_SITES = [
    dict(id="site-alpha", name="Sector North BOP Alpha", region="Northern Frontier", timezone="UTC", retention_days=90),
    dict(id="site-bravo", name="Sector North BOP Bravo", region="Northern Frontier", timezone="UTC", retention_days=90),
]

INITIAL_CAMS = []

INITIAL_FENCE_RULES = []

TYPE_SEV = {
    "intrusion": "high", "watchlist": "high", "anpr": "med",
    "loiter": "med", "night": "low", "weapon": "high",
}

INITIAL_ALERTS = []

LEGACY_DUMMY_CAM_SIGNATURES = {
    "cam-1": "CAM-01 · Live Camera Feed",
    "cam-2": "CAM-02 · Perimeter Fixture Stream",
}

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
        if db.get_bind().dialect.name == "postgresql":
            # Serialize overlapping deploys until parent and rule inserts commit.
            db.execute(text("SELECT pg_advisory_xact_lock(472916308)"))
        # 1. Parent sites must exist and be flushed before cameras or rules.
        existing_site_ids = {row[0] for row in db.query(models.Site.id).filter(
            models.Site.id.in_([item["id"] for item in INITIAL_SITES])
        ).all()}
        for s in INITIAL_SITES:
            if s["id"] not in existing_site_ids:
                db.add(models.Site(**s))
                existing_site_ids.add(s["id"])
        db.flush()

        # 2. Remove legacy auto-seeded dummy cameras (cam-1 / cam-2 with empty RTSP URL)
        # and ghost browser-webcam rows without RTSP URLs persisted by older builds.
        all_db_cams = db.query(models.Camera).all()
        dummy_cam_ids = []
        for cam in all_db_cams:
            has_rtsp = bool((cam.rtsp_url or "").strip())
            if has_rtsp:
                continue
            cname = cam.name or ""
            is_legacy_seeded = cam.id in LEGACY_DUMMY_CAM_SIGNATURES and (
                cname == LEGACY_DUMMY_CAM_SIGNATURES.get(cam.id)
                or cname.startswith(("CAM-01 ·", "CAM-02 ·"))
            )
            is_ghost_webcam = any(tok in cname.lower() for tok in ("integrated webcam", "truevision", "laptop camera"))
            if is_legacy_seeded or is_ghost_webcam:
                dummy_cam_ids.append(cam.id)
        if dummy_cam_ids:
            from sqlalchemy.exc import IntegrityError
            try:
                with db.begin_nested():
                    db.query(models.Alert).filter(models.Alert.cam_id.in_(dummy_cam_ids)).update(
                        {models.Alert.cam_id: None}, synchronize_session=False
                    )
            except IntegrityError:
                pass
            try:
                with db.begin_nested():
                    db.query(models.EvidenceAsset).filter(models.EvidenceAsset.camera_id.in_(dummy_cam_ids)).update(
                        {models.EvidenceAsset.camera_id: None}, synchronize_session=False
                    )
            except IntegrityError:
                db.query(models.EvidenceAsset).filter(models.EvidenceAsset.camera_id.in_(dummy_cam_ids)).delete(
                    synchronize_session=False
                )
            db.query(models.FenceRule).filter(models.FenceRule.camera_id.in_(dummy_cam_ids)).delete(
                synchronize_session=False
            )
            db.query(models.RuleSetVersion).filter(models.RuleSetVersion.camera_id.in_(dummy_cam_ids)).delete(
                synchronize_session=False
            )
            db.query(models.CameraCredentialReference).filter(
                models.CameraCredentialReference.camera_id.in_(dummy_cam_ids)
            ).delete(synchronize_session=False)
            db.query(models.Camera).filter(models.Camera.id.in_(dummy_cam_ids)).delete(
                synchronize_session=False
            )
            db.flush()

        # Cameras depend on sites and must be flushed before fence_rules or alerts.
        camera_sites = {cid: site for cid, site in db.query(models.Camera.id, models.Camera.site_id).filter(
            models.Camera.id.in_([item["id"] for item in INITIAL_CAMS])
        ).all()} if INITIAL_CAMS else {}
        for c in INITIAL_CAMS:
            if c["id"] not in camera_sites:
                site_id = c.get("site_id", "site-alpha")
                if site_id not in existing_site_ids:
                    logger.warning(
                        "Skipping seed camera '%s': parent site '%s' missing.",
                        c["id"],
                        site_id,
                    )
                    continue
                db.add(models.Camera(**c))
                camera_sites[c["id"]] = site_id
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

        existing_rule_ids = {row[0] for row in db.query(models.FenceRule.id).filter(
            models.FenceRule.id.in_([item["id"] for item in INITIAL_FENCE_RULES])
        ).all()}
        for r in INITIAL_FENCE_RULES:
            if r["id"] not in existing_rule_ids:
                site_id = r.get("site_id", "site-alpha")
                camera_id = r["camera_id"]
                if site_id not in existing_site_ids or camera_sites.get(camera_id) != site_id:
                    logger.warning(
                        "Skipping seed fence rule '%s': parent site '%s' or camera '%s' missing or mismatched.",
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
            existing_users = {u.username.lower(): u for u in db.query(models.User).filter(
                func.lower(models.User.username).in_([name.lower() for name, _, _ in DEMO_USERS])
            ).all()}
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
            existing_alert_ids = {row[0] for row in db.query(models.Alert.id).filter(
                models.Alert.id.in_([f"EVT-{n:04d}" for n in range(1, len(INITIAL_ALERTS) + 1)])
            ).all()}
            cams_by_id = {c["id"]: c for c in INITIAL_CAMS}
            for seq, (type_, cam_id, mins_ago, detail, reviewed, state) in enumerate(INITIAL_ALERTS, start=1):
                alert_id = f"EVT-{seq:04d}"
                if alert_id in existing_alert_ids:
                    continue
                cam = cams_by_id.get(cam_id)
                site_id = (cam or {}).get("site_id", "site-alpha")
                if not cam or camera_sites.get(cam_id) != site_id or site_id not in existing_site_ids:
                    logger.warning(
                        "Skipping seed alert '%s': parent site '%s' or camera '%s' missing or mismatched.",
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
