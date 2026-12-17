"""
Real-time Watchlist Face Matching Engine using OpenCV YuNet + SFace ONNX models.

Extracts 128-D face embeddings from encrypted Watchlist Reference photos (cached in
memory by entry ID + SHA-256) and matches faces detected in live camera frames across
angles, lighting variations, tight crops, and mirrored webcams.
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

# Tuned for real-world webcam/phone-screen vs reference photo matching across angles & lighting.
DEFAULT_COSINE_THRESHOLD = float(os.getenv("IBVAP_WATCHLIST_COSINE_THRESHOLD", "0.30"))
YUNET_SCORE_THRESHOLD = float(os.getenv("IBVAP_YUNET_SCORE_THRESHOLD", "0.45"))

_lock = threading.Lock()
_detector: Any = None
_recognizer: Any = None
_load_attempted = False
# Cache key: (entry_id, sha256) -> list of 128-D SFace feature arrays (bounded to prevent unbounded growth)
_MAX_EMBEDDING_CACHE_ENTRIES = int(os.getenv("IBVAP_WATCHLIST_CACHE_MAX", "128"))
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
                YUNET_SCORE_THRESHOLD,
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


def _enhance_low_light(image_bgr: np.ndarray) -> np.ndarray:
    """Apply mild CLAHE on L-channel for dimly lit camera/reference images."""
    try:
        lab = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2LAB)
        l_chan, a_chan, b_chan = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        merged = cv2.merge((clahe.apply(l_chan), a_chan, b_chan))
        return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
    except Exception:
        return image_bgr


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

    max_side = 640.0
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
            if w < 12 or h < 12:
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


def _detect_with_fallbacks(image_bgr: np.ndarray, *, try_rotations: bool = False) -> List[Tuple[List[float], np.ndarray]]:
    """Run _detect_and_embed, falling back to padded/CLAHE/rotated variants if needed."""
    found = _detect_and_embed(image_bgr)
    if found:
        return found

    def _detect_padded(img: np.ndarray) -> List[Tuple[List[float], np.ndarray]]:
        ih, iw = img.shape[:2]
        py, px = max(24, int(ih * 0.25)), max(24, int(iw * 0.25))
        padded = cv2.copyMakeBorder(img, py, py, px, px, cv2.BORDER_CONSTANT, value=(128, 128, 128))
        raw = _detect_and_embed(padded)
        mapped: List[Tuple[List[float], np.ndarray]] = []
        ph, pw = padded.shape[:2]
        for box, feat in raw:
            nx1 = max(0.0, min(1.0, (box[0] * pw - px) / max(iw, 1)))
            ny1 = max(0.0, min(1.0, (box[1] * ph - py) / max(ih, 1)))
            nx2 = max(nx1, min(1.0, (box[2] * pw - px) / max(iw, 1)))
            ny2 = max(ny1, min(1.0, (box[3] * ph - py) / max(ih, 1)))
            mapped.append(([nx1, ny1, nx2, ny2], feat))
        return mapped

    found = _detect_padded(image_bgr)
    if found:
        return found

    enhanced = _enhance_low_light(image_bgr)
    found = _detect_and_embed(enhanced) or _detect_padded(enhanced)
    if found or not try_rotations:
        return found

    # Handle EXIF-unrotated phone portrait uploads (90 / 270 / 180 deg)
    for rot_code in (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE, cv2.ROTATE_180):
        rotated = cv2.rotate(image_bgr, rot_code)
        found = _detect_and_embed(rotated) or _detect_padded(rotated)
        if found:
            return found
    return []


def _get_entry_embeddings(entry: models.WatchlistEntry) -> List[np.ndarray]:
    """Decrypt and embed an active watchlist reference photo, with in-memory caching.

    Stores both original and horizontally-mirrored embeddings so mirrored webcams
    and off-angle poses match reliably.
    """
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

        embedded = _detect_with_fallbacks(ref_img, try_rotations=True)
        features = [feat for _, feat in embedded]

        # Also add horizontally-flipped embedding to cover mirrored webcams & opposite 3/4 turns
        if features:
            flipped_img = cv2.flip(ref_img, 1)
            flipped_emb = _detect_with_fallbacks(flipped_img, try_rotations=True)
            features.extend(feat for _, feat in flipped_emb)
    except Exception as exc:
        logger.warning("Failed to extract reference embedding for %s: %s", entry.id, exc)
        features = []

    if features:
        with _lock:
            if len(_embedding_cache) >= _MAX_EMBEDDING_CACHE_ENTRIES and cache_key not in _embedding_cache:
                oldest_key = next(iter(_embedding_cache))
                _embedding_cache.pop(oldest_key, None)
            _embedding_cache[cache_key] = features
    return features


def warm_entry(entry: models.WatchlistEntry) -> int:
    """Pre-compute and cache embeddings for a newly uploaded watchlist entry."""
    return len(_get_entry_embeddings(entry))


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

    probe_faces = _detect_with_fallbacks(frame_bgr, try_rotations=False)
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
                    with _lock:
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
