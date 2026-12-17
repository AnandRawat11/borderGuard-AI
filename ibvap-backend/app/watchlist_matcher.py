"""
Real-time Watchlist Face Matching Engine using OpenCV YuNet + SFace ONNX models.

Extracts 128-D face embeddings from encrypted Watchlist Reference photos (cached in
memory by entry ID + SHA-256) and matches faces detected in live camera frames.
"""
import base64
import logging
import os
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from . import models, security

logger = logging.getLogger("ibvap.watchlist_matcher")

_MODELS_DIR = Path(__file__).resolve().parent.parent / "models"
_YUNET_PATH = _MODELS_DIR / "face_detection_yunet_2023mar.onnx"
_SFACE_PATH = _MODELS_DIR / "face_recognition_sface_2021dec.onnx"

# OpenCV SFace official cosine threshold is 0.363; 0.38 reduces false positives on webcams.
DEFAULT_COSINE_THRESHOLD = float(os.getenv("IBVAP_WATCHLIST_COSINE_THRESHOLD", "0.38"))

_lock = threading.Lock()
_detector: Any = None
_recognizer: Any = None
_load_attempted = False
# Cache key: (entry_id, sha256) -> list of 128-D SFace feature arrays
_embedding_cache: Dict[Tuple[str, str], List[np.ndarray]] = {}


def _ensure_models_loaded() -> bool:
    global _detector, _recognizer, _load_attempted
    if _detector is not None and _recognizer is not None:
        return True
    if _load_attempted:
        return False
    with _lock:
        if _detector is not None and _recognizer is not None:
            return True
        if _load_attempted:
            return False
        _load_attempted = True
        if not (_YUNET_PATH.is_file() and _SFACE_PATH.is_file()):
            logger.info(
                "Watchlist face matcher models not found at %s; staying in reference-only mode.",
                _MODELS_DIR,
            )
            return False
        if not (hasattr(cv2, "FaceDetectorYN") and hasattr(cv2, "FaceRecognizerSF")):
            logger.warning("OpenCV build lacks FaceDetectorYN / FaceRecognizerSF.")
            return False
        try:
            _detector = cv2.FaceDetectorYN.create(
                str(_YUNET_PATH),
                "",
                (320, 320),
                0.72,
                0.3,
                50,
            )
            _recognizer = cv2.FaceRecognizerSF.create(str(_SFACE_PATH), "")
            logger.info("Watchlist face matcher initialized (YuNet + SFace).")
            return True
        except Exception as exc:
            logger.warning("Failed to initialize Watchlist YuNet/SFace models: %s", exc)
            _detector = None
            _recognizer = None
            return False


def is_available() -> bool:
    """Return True when YuNet + SFace ONNX models are present and loaded."""
    return _ensure_models_loaded()


def invalidate_cache(entry_id: Optional[str] = None) -> None:
    """Clear cached embeddings for one entry or all entries."""
    with _lock:
        if entry_id is None:
            _embedding_cache.clear()
        else:
            for k in [key for key in _embedding_cache if key[0] == entry_id]:
                _embedding_cache.pop(k, None)


def _detect_and_embed(image_bgr: np.ndarray) -> List[Tuple[List[float], np.ndarray]]:
    """Detect faces with YuNet and compute 128-D SFace embeddings.

    Returns list of ([nx1, ny1, nx2, ny2], embedding) where coordinates are normalized 0..1.
    """
    if image_bgr is None or image_bgr.size == 0:
        return []
    if not _ensure_models_loaded():
        return []

    orig_h, orig_w = image_bgr.shape[:2]
    if orig_h < 20 or orig_w < 20:
        return []

    max_side = 960.0
    scale = min(1.0, max_side / max(orig_w, orig_h))
    if scale < 1.0:
        proc = cv2.resize(
            image_bgr,
            (max(32, int(orig_w * scale)), max(32, int(orig_h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        proc = image_bgr

    ph, pw = proc.shape[:2]
    results: List[Tuple[List[float], np.ndarray]] = []
    with _lock:
        _detector.setInputSize((pw, ph))
        _, faces = _detector.detect(proc)
        if faces is None or len(faces) == 0:
            return []
        for face in faces:
            x, y, w, h = float(face[0]), float(face[1]), float(face[2]), float(face[3])
            if w < 14 or h < 14:
                continue
            try:
                aligned = _recognizer.alignCrop(proc, face)
                feat = _recognizer.feature(aligned)
            except Exception:
                continue
            nx1 = max(0.0, min(1.0, x / pw))
            ny1 = max(0.0, min(1.0, y / ph))
            nx2 = max(nx1, min(1.0, (x + w) / pw))
            ny2 = max(ny1, min(1.0, (y + h) / ph))
            results.append(([nx1, ny1, nx2, ny2], feat.copy()))
    return results


def _get_entry_embeddings(entry: models.WatchlistEntry) -> List[np.ndarray]:
    """Decrypt and embed an active watchlist reference photo, with in-memory caching."""
    cache_key = (entry.id, entry.reference_sha256 or "")
    with _lock:
        cached = _embedding_cache.get(cache_key)
        if cached is not None:
            return cached

    if not getattr(entry, "reference_bytes_enc", None):
        return []
    try:
        decrypted_b64 = security.decrypt_field(entry.reference_bytes_enc)
        if not decrypted_b64:
            return []
        raw_bytes = base64.b64decode(decrypted_b64)
        ref_img = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if ref_img is None or ref_img.size == 0:
            return []
        embedded = _detect_and_embed(ref_img)
        features = [feat for _, feat in embedded]
    except Exception as exc:
        logger.warning("Failed to extract reference embedding for %s: %s", entry.id, exc)
        features = []

    with _lock:
        _embedding_cache[cache_key] = features
    return features


def match_frame(
    frame_bgr: np.ndarray,
    entries: List[models.WatchlistEntry],
    threshold: Optional[float] = None,
) -> Dict[str, Any]:
    """Match every face in `frame_bgr` against active watchlist `entries`."""
    if not _ensure_models_loaded():
        return {
            "matcherAvailable": False,
            "matcherMode": "reference_only",
            "facesDetected": 0,
            "matches": [],
        }

    active_entries = [e for e in entries if getattr(e, "active", False)]
    if not active_entries:
        return {
            "matcherAvailable": True,
            "matcherMode": "sface_local",
            "facesDetected": 0,
            "matches": [],
        }

    probe_faces = _detect_and_embed(frame_bgr)
    if not probe_faces:
        return {
            "matcherAvailable": True,
            "matcherMode": "sface_local",
            "facesDetected": 0,
            "matches": [],
        }

    cos_thresh = threshold if threshold is not None else DEFAULT_COSINE_THRESHOLD
    matches: List[Dict[str, Any]] = []

    for norm_box, probe_feat in probe_faces:
        best_entry: Optional[models.WatchlistEntry] = None
        best_sim = -1.0

        for entry in active_entries:
            ref_feats = _get_entry_embeddings(entry)
            for ref_feat in ref_feats:
                try:
                    sim = float(
                        _recognizer.match(
                            ref_feat,
                            probe_feat,
                            cv2.FaceRecognizerSF_FR_COSINE,
                        )
                    )
                except Exception:
                    continue
                if sim > best_sim:
                    best_sim = sim
                    best_entry = entry

        if best_entry is not None and best_sim >= cos_thresh:
            # Map cosine similarity [threshold..0.85] -> readable confidence [65..99]%
            scaled = 65.0 + ((best_sim - cos_thresh) / max(0.85 - cos_thresh, 0.1)) * 34.0
            conf_pct = int(max(50, min(99, round(scaled))))
            matches.append(
                {
                    "entryId": best_entry.id,
                    "label": best_entry.label,
                    "similarity": round(best_sim, 4),
                    "confidence": conf_pct,
                    "normalizedBox": [round(v, 4) for v in norm_box],
                }
            )

    return {
        "matcherAvailable": True,
        "matcherMode": "sface_local",
        "facesDetected": len(probe_faces),
        "matches": matches,
    }
