"""
Video stream manager, bounded queue, and ingestion worker for IBVAP (PRD v3 FR-1, FR-2).
Supports RTSP network streams, recorded video fixtures, and OpenCV tactical scenes
with Drop-Oldest bounded backpressure, telemetry metrics, and worker failure isolation.
"""
import time
import asyncio
from functools import wraps
from pathlib import Path
import math
import random
import cv2
import numpy as np
import threading
import os
import logging
import ipaddress
from urllib.parse import urlparse
from typing import Dict, List, Optional, Tuple, Any

from .tracker import ObjectTracker, Track
from .yolo_detector import YOLODetector
from .database import SessionLocal

# Prevent OpenCV background thread pool and FFmpeg frame-threading crashes
try:
    cv2.setNumThreads(1)
except Exception:
    pass

# Force single-threaded FFmpeg codec decoding per stream to eliminate libavcodec pthread_frame assertion crashes
os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|stimeout;5000000|threads;1")

logger = logging.getLogger("ibvap.video")
_detector_lock = threading.Lock()
_workers_lock = threading.Lock()
_lifecycle_lock = threading.RLock()
_probe_slots = threading.BoundedSemaphore(2)
LOW_MEMORY = os.getenv("LOW_MEMORY_MODE", "false").lower() in ("1", "true", "yes")


def _serialized_lifecycle(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        with _lifecycle_lock:
            return fn(*args, **kwargs)
    return wrapped


def _setting(name, default, lo, hi):
    try:
        return max(lo, min(hi, int(os.getenv(name, default))))
    except ValueError:
        logger.warning("Invalid %s, using %s", name, default)
        return default


def _open_network(source, timeout_ms=5000):
    return cv2.VideoCapture(source, cv2.CAP_FFMPEG, [
        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout_ms,
        cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout_ms,
    ])

_closed_cameras: set = set()


def memory_snapshot():
    """Linux process and cgroup counters in bytes. Missing or unlimited values stay null."""
    def counter(*names):
        for name in names:
            try:
                value = int(Path("/sys/fs/cgroup", name).read_text().strip())
                return value if value < 2 ** 60 else None
            except (OSError, ValueError):
                continue
        return None

    process = {}
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            if line.startswith(("VmRSS:", "VmHWM:")):
                key, value, _ = line.split()
                process[key] = int(value) * 1024
    except (OSError, ValueError):
        logger.debug("Linux process counters unavailable")
    return {
        "rss": process.get("VmRSS:"),
        "peak_rss": process.get("VmHWM:"),
        "container": counter("memory.current", "memory/memory.usage_in_bytes"),
        "container_peak": counter("memory.peak", "memory/memory.max_usage_in_bytes"),
        "container_limit": counter("memory.max", "memory/memory.limit_in_bytes"),
    }


def _mask_uri(uri: str) -> str:
    """Mask credentials in a URI for safe display in logs, errors, and status frames."""
    if not uri or "://" not in uri:
        return uri
    uri = uri.split("?", 1)[0].split("#", 1)[0]
    scheme, rest = uri.split("://", 1)
    if "@" not in rest:
        return uri
    auth_part, host_part = rest.rsplit("@", 1)
    user = auth_part.split(":", 1)[0]
    return f"{scheme}://{user}:****@{host_part}"


def _sanitize_error_message(message: str, source_uri: str = "") -> str:
    """Remove any embedded source URI credentials from error messages."""
    sanitized = str(message)
    if source_uri and source_uri in sanitized:
        sanitized = sanitized.replace(source_uri, _mask_uri(source_uri))
    return sanitized


ALLOWED_STREAM_SCHEMES = {"rtsp", "rtsps", "http", "https"}
_METADATA_HOSTNAMES = {"metadata.google.internal", "metadata.goog", "instance-data"}


def validate_stream_source_url(raw_url: Optional[str], *, require_non_empty: bool = False) -> str:
    """
    Validate a camera stream URL against allowed schemes and SSRF metadata/reserved targets.
    Empty string is permitted for webcam/fixture cameras unless ``require_non_empty=True``.
    """
    cleaned = (raw_url or "").strip()
    if not cleaned:
        if require_non_empty:
            raise ValueError("Stream URL is required for RTSP onboarding probe.")
        return ""

    parsed = urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    if scheme not in ALLOWED_STREAM_SCHEMES:
        raise ValueError(f"Unsupported stream URI scheme '{scheme or 'none'}'; allowed: rtsp, rtsps, http, https.")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise ValueError("Stream URI must include a valid hostname or IP address.")

    if hostname in _METADATA_HOSTNAMES:
        raise ValueError("Metadata service hostnames are blocked for stream URLs.")

    block_private = os.getenv("IBVAP_BLOCK_PRIVATE_RTSP", "false").strip().lower() in ("1", "true", "yes", "on")
    allowed_private = {
        h.strip().lower()
        for h in os.getenv("IBVAP_ALLOWED_RTSP_HOSTS", "").split(",")
        if h.strip()
    }

    try:
        ip_obj = ipaddress.ip_address(hostname)
    except ValueError:
        ip_obj = None

    if ip_obj is not None:
        if ip_obj.is_link_local or ip_obj.is_unspecified or ip_obj.is_multicast:
            raise ValueError("Link-local, multicast, and unspecified IP targets are blocked for stream URLs.")
        if block_private and hostname not in allowed_private and (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_reserved):
            raise ValueError("Private/loopback IP stream targets are disabled by IBVAP_BLOCK_PRIVATE_RTSP.")

    return cleaned


def _decode_fourcc(fourcc_val: float) -> str:
    try:
        code_int = int(fourcc_val)
        if code_int <= 0:
            return "unknown"
        chars = [chr((code_int >> (8 * i)) & 0xFF) for i in range(4)]
        decoded = "".join(c if 32 <= ord(c) < 127 else "" for c in chars).strip()
        return decoded or "unknown"
    except Exception:
        return "unknown"


def probe_rtsp_stream(source_url: str, timeout_seconds: float = 3.5) -> Dict[str, Any]:
    """
    Open a bounded OpenCV VideoCapture session to verify camera stream reachability,
    read at least one frame, and report real resolution, FPS, and codec metadata.
    """
    validated_url = validate_stream_source_url(source_url, require_non_empty=True)
    masked = _mask_uri(validated_url)
    result: Dict[str, Any] = {
        "reachability": False,
        "detected_resolution": None,
        "measured_fps": None,
        "codec": None,
        "ready_for_activation": False,
        "source_uri": masked,
        "error": None,
    }

    def _run_probe():
        cap = None
        try:
            cap = _open_network(validated_url, int(timeout_seconds * 1000))
            if not cap or not cap.isOpened():
                result["error"] = f"Unable to open stream endpoint {masked}"
                return
            t_start = time.time()
            ret, frame = cap.read()
            if not ret or frame is None:
                result["error"] = f"Stream opened but no readable video frame received from {masked}"
                return
            elapsed = max(0.001, time.time() - t_start)
            h, w = frame.shape[:2]
            raw_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            measured_fps = round(raw_fps, 2) if 0.5 <= raw_fps <= 240.0 else round(min(30.0, 1.0 / elapsed), 2)
            codec = _decode_fourcc(cap.get(cv2.CAP_PROP_FOURCC))
            result.update({
                "reachability": True,
                "detected_resolution": f"{int(w)}x{int(h)}",
                "measured_fps": measured_fps,
                "codec": codec,
                "ready_for_activation": True,
                "error": None,
            })
        except Exception as exc:
            result["error"] = _sanitize_error_message(str(exc), validated_url)
        finally:
            if cap is not None:
                try:
                    cap.release()
                except Exception:
                    pass

    if not _probe_slots.acquire(blocking=False):
        return {**result, "error": "Camera probes busy. Retry shortly."}

    def bounded_probe():
        try:
            _run_probe()
        finally:
            _probe_slots.release()

    worker = threading.Thread(target=bounded_probe, daemon=True)
    worker.start()
    worker.join(timeout=max(0.5, float(timeout_seconds)))
    if worker.is_alive():
        result["error"] = f"Timed out after {timeout_seconds:.1f}s probing {masked}"
        result["reachability"] = False
        result["ready_for_activation"] = False
    return result


def _detections_to_tracker_input(
    detections: List[Dict[str, Any]],
    frame_w: int,
    frame_h: int,
) -> List[Dict[str, Any]]:
    """
    Convert pixel/normalized detector outputs into 0-100% image-plane XYWH boxes
    for ``ObjectTracker`` so tracked centroids match ``FenceRule`` coordinates.
    Does not mutate the caller's detection dicts.
    """
    if frame_w <= 0 or frame_h <= 0:
        return list(detections)

    tracker_dets: List[Dict[str, Any]] = []
    for det in detections:
        item = dict(det)
        if item.get("box_xywh") is None:
            box = item.get("box")
            box_px = item.get("box_px")
            if isinstance(box_px, (list, tuple)) and len(box_px) == 4:
                bx, by, bw, bh = [float(v) for v in box_px]
                item["box_xywh"] = [
                    round((bx / frame_w) * 100.0, 2),
                    round((by / frame_h) * 100.0, 2),
                    round((bw / frame_w) * 100.0, 2),
                    round((bh / frame_h) * 100.0, 2),
                ]
            elif isinstance(box, (list, tuple)) and len(box) == 4:
                x1, y1, x2, y2 = [float(v) for v in box]
                item["box_xywh"] = [
                    round((x1 / frame_w) * 100.0, 2),
                    round((y1 / frame_h) * 100.0, 2),
                    round((max(0.0, x2 - x1) / frame_w) * 100.0, 2),
                    round((max(0.0, y2 - y1) / frame_h) * 100.0, 2),
                ]
        tracker_dets.append(item)
    return tracker_dets


class BoundedFrameQueue:
    """Thread-safe bounded queue with drop-oldest overflow policy (FR-2)."""
    def __init__(self, maxsize: int = 30):
        self.maxsize = max(1, int(maxsize))
        self._queue: List[Tuple[np.ndarray, float]] = []  # [(frame, timestamp)]
        self._lock = threading.Lock()
        self.dropped_frames = 0
        self.total_enqueued = 0

    def push(self, frame: np.ndarray, timestamp: Optional[float] = None) -> bool:
        ts = timestamp if timestamp is not None else time.time()
        dropped_count = None
        with self._lock:
            self.total_enqueued += 1
            if len(self._queue) >= self.maxsize:
                # Drop oldest stale frame (FR-2.2)
                self._queue.pop(0)
                self.dropped_frames += 1
                if self.dropped_frames == 1 or self.dropped_frames % 100 == 0:
                    dropped_count = self.dropped_frames
            self._queue.append((frame, ts))
        if dropped_count is not None:
            logger.warning("[QUEUE] Dropped %d stale frame(s) (maxsize=%d)", dropped_count, self.maxsize)
        return True

    def pop(self) -> Optional[Tuple[np.ndarray, float]]:
        with self._lock:
            if not self._queue:
                return None
            return self._queue.pop(0)

    def get_stats(self) -> Dict[str, Any]:
        with self._lock:
            depth = len(self._queue)
            oldest_age = (time.time() - self._queue[0][1]) if self._queue else 0.0
            return {
                "depth": depth,
                "max_depth": self.maxsize,
                "dropped_frames": self.dropped_frames,
                "total_enqueued": self.total_enqueued,
                "oldest_frame_age_sec": round(oldest_age, 3),
            }


class VideoCaptureWorker:
    """Asynchronous video ingestion and analytics worker (FR-1, FR-2)."""
    def __init__(self, cam_id: str, source_uri: str, max_queue_size: Optional[int] = None, session_factory=None):
        self.cam_id = cam_id
        self.viewers = 0
        self.last_view = time.monotonic()
        self.source_uri = source_uri
        self.session_factory = session_factory or SessionLocal
        resolved_qsize = max_queue_size if max_queue_size is not None else _setting("IBVAP_CAPTURE_QUEUE_MAXSIZE", 1 if LOW_MEMORY else 6, 1, 30)
        self.queue = BoundedFrameQueue(maxsize=max(1, resolved_qsize))
        self.tracker = ObjectTracker(cam_id)
        self.detector = None  # Load only on the first usable frame.
        
        self.running = False
        self.cap = None
        self._cap_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._stop_event = threading.Event()
        self.last_frame_bytes: Optional[bytes] = None
        self.last_frame_shape: Tuple[int, int] = (360, 640)
        self.last_detections: List[Dict[str, Any]] = []
        self.last_tracks: List[Track] = []
        self.last_updated_at: float = 0.0
        self.fps = 0.0
        self.inference_latency_ms = 0.0
        self.last_error: Optional[str] = None
        self.last_detector_error: Optional[str] = None
        self.processed_frames = 0
        self.night_mode = False
        self.max_capture_fps = _setting("IBVAP_STREAM_MAX_FPS", 10 if LOW_MEMORY else 15, 2, 60)
        self.max_edge = _setting("IBVAP_STREAM_MAX_EDGE", 960 if LOW_MEMORY else 1920, 320, 4096)
        self.inference_stride = _setting("IBVAP_INFERENCE_STRIDE", 4, 1, 120)
        try:
            self.min_inference_interval = max(0.05, float(os.getenv("IBVAP_MIN_INFERENCE_INTERVAL", "0.25")))
        except ValueError:
            self.min_inference_interval = 0.25
        self._last_inference_at = 0.0
        self._next_inference_at = 0.0
        
        self._capture_thread: Optional[threading.Thread] = None
        self._process_thread: Optional[threading.Thread] = None

        if self.source_uri.startswith(("rtsp://", "rtsps://", "http://", "https://")):
            self._generate_status_frame(
                "RTSP INITIALIZING",
                f"Connecting to RTSP endpoint: {_mask_uri(self.source_uri)}",
            )

    def _generate_status_frame(self, status: str, detail: str = "", is_error: bool = False):
        """Render a tactical status screen when waiting for RTSP camera connection or when disconnected."""
        img = np.zeros((360, 640, 3), dtype=np.uint8)
        img[:] = (20, 18, 12)  # Dark tactical slate/navy background

        # Subtle grid lines
        for y in range(40, 360, 40):
            cv2.line(img, (0, y), (640, y), (30, 26, 18), 1)
        for x in range(40, 640, 40):
            cv2.line(img, (x, 0), (x, 360), (30, 26, 18), 1)

        # Center target crosshairs
        cv2.line(img, (300, 180), (340, 180), (50, 45, 30), 1)
        cv2.line(img, (320, 160), (320, 200), (50, 45, 30), 1)

        # Header bar
        cv2.rectangle(img, (0, 0), (640, 32), (32, 28, 20), -1)
        cv2.putText(img, f"IBVAP TACTICAL INGESTION · {self.cam_id.upper()}", (14, 21), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (220, 230, 240), 1)
        
        ts_str = time.strftime("%Y-%m-%d %H:%M:%S UTC")
        cv2.putText(img, ts_str, (440, 21), cv2.FONT_HERSHEY_SIMPLEX, 0.40, (160, 175, 190), 1)

        # Status badge
        badge_color = (40, 40, 200) if is_error else (20, 140, 220)  # Red for error, Amber for connecting
        badge_text = f"[{status}]"
        cv2.rectangle(img, (160, 105), (480, 145), badge_color, -1)
        cv2.putText(img, badge_text, (180, 132), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (255, 255, 255), 2)

        # Source URI display (safely mask passwords if present)
        masked_uri = _mask_uri(self.source_uri)
        safe_detail = _sanitize_error_message(detail, self.source_uri)

        cv2.putText(img, "RTSP Source:", (50, 185), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (180, 190, 200), 1)
        cv2.putText(img, masked_uri[:65], (165, 185), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (100, 220, 255), 1)

        # Detail text
        lines = [line.strip() for line in safe_detail.split("\n") if line.strip()]
        y_pos = 220
        for l in lines[:3]:
            cv2.putText(img, l[:75], (50, y_pos), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (140, 150, 165), 1)
            y_pos += 24

        # Footer diagnostics
        cv2.rectangle(img, (0, 335), (640, 360), (25, 22, 16), -1)
        protocol_text = "PROTOCOL: RTSP/H.264 (FFMPEG TCP) · RECONNECT ENGINE ACTIVE"
        cv2.putText(img, protocol_text, (14, 351), cv2.FONT_HERSHEY_SIMPLEX, 0.36, (120, 135, 150), 1)

        success, buf = cv2.imencode('.jpg', img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
        if success:
            with self._state_lock:
                self.last_frame_bytes = buf.tobytes()

    def start(self):
        if self.running:
            return
        self._stop_event.clear()
        self.running = True
        self._capture_thread = threading.Thread(target=self._capture_loop, daemon=True, name=f"Capture-{self.cam_id}")
        self._process_thread = threading.Thread(target=self._process_loop, daemon=True, name=f"Process-{self.cam_id}")
        self._capture_thread.start()
        self._process_thread.start()
        logger.info(f"[WORKER] Started capture worker for {self.cam_id} on source: {_mask_uri(self.source_uri)}")

    def _capture_loop(self):
        retry_delay = 2.0
        has_connected_once = False
        while self.running:
            cap = None
            try:
                if self.source_uri.startswith(("rtsp://", "rtsps://", "http://", "https://")):
                    cap = _open_network(self.source_uri)
                else:
                    cap = cv2.VideoCapture(self.source_uri)

                with self._cap_lock:
                    self.cap = cap

                if not self.running:
                    break

                if not cap.isOpened():
                    self.last_error = f"Cannot connect to camera source: {_mask_uri(self.source_uri)}"
                    self._generate_status_frame(
                        "RTSP OFFLINE / UNREACHABLE",
                        f"Cannot connect to RTSP stream at: {_mask_uri(self.source_uri)}\nEnsure camera is powered on and accessible on network.\nRetrying connection in background...",
                        is_error=True
                    )
                    if self._stop_event.wait(retry_delay):
                        break
                    retry_delay = min(retry_delay * 1.5, 10.0)
                    continue

                if has_connected_once:
                    self.tracker.reset()
                has_connected_once = True
                self.last_error = None
                retry_delay = 2.0
                consecutive_file_failures = 0
                is_local_file = os.path.exists(self.source_uri)
                src_fps = 0.0
                if is_local_file:
                    try:
                        src_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
                    except Exception:
                        src_fps = 0.0
                if is_local_file:
                    target_fps = max(5.0, min(src_fps if src_fps > 0.0 else 25.0, 30.0))
                    frame_interval = 1.0 / (min(target_fps, self.max_capture_fps) if LOW_MEMORY else target_fps)
                else:
                    frame_interval = 1.0 / self.max_capture_fps

                while self.running and cap.isOpened():
                    loop_t0 = time.time()
                    ret, frame = cap.read()
                    if not ret or frame is None or not frame.size:
                        if not self.running:
                            break
                        # For video file fixture, loop back to beginning
                        if is_local_file:
                            consecutive_file_failures += 1
                            if consecutive_file_failures > 3:
                                self.last_error = "Fixture stream read failed repeatedly; reopening"
                                break
                            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                            self.tracker.reset()
                            if self._stop_event.wait(0.033):
                                break
                            continue
                        else:
                            self.last_error = "Stream ended or disconnected"
                            self._generate_status_frame(
                                "RTSP DISCONNECTED",
                                f"Stream lost: {_mask_uri(self.source_uri)}\nReconnecting...",
                                is_error=True
                            )
                            break

                    consecutive_file_failures = 0
                    edge = max(frame.shape[:2])
                    if edge > self.max_edge:
                        scale = self.max_edge / edge
                        frame = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                    self.queue.push(frame, time.time())
                    elapsed_read = time.time() - loop_t0
                    sleep_time = frame_interval - elapsed_read
                    if sleep_time > 0.001:
                        if self._stop_event.wait(sleep_time):  # FPS-paced yield to prevent busy-spin & CPU heat
                            break

            except Exception as e:
                safe_err = _sanitize_error_message(str(e), self.source_uri)
                self.last_error = f"Capture error: {safe_err}"
                logger.error(f"[WORKER ERROR] Capture failed on {self.cam_id}: {safe_err}")
                self._generate_status_frame(
                    "RTSP ERROR",
                    f"Capture error on {_mask_uri(self.source_uri)}: {safe_err}\nRetrying...",
                    is_error=True
                )
                if self._stop_event.wait(2.0):
                    break
            finally:
                # Only the capture thread may release a native handle in use by read().
                with self._cap_lock:
                    self.cap = None
                if cap is not None:
                    try:
                        cap.release()
                    except Exception:
                        logger.exception("Capture release failed for %s", self.cam_id)
            if self.running and self.last_error:
                self._stop_event.wait(retry_delay)

    def _process_loop(self):
        from .rule_engine import evaluate_track_against_rules_sync
        
        frame_count = 0
        start_t = time.time()

        while self.running:
            try:
                item = self.queue.pop()
                if item is None:
                    time.sleep(0.02)
                    continue

                frame, frame_ts = item
                h, w = frame.shape[:2]
                self.last_frame_shape = (h, w)

                # Always encode clean frame for live MJPEG streaming
                success, buf = cv2.imencode('.jpg', frame, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
                if success:
                    with self._state_lock:
                        self.last_frame_bytes = buf.tobytes()

                is_local_fixture = bool(self.source_uri and os.path.exists(self.source_uri))
                now_inf = time.time()
                stride_hit = (self.processed_frames % self.inference_stride == 0)
                # Preserve deterministic fixture cadence outside the constrained profile.
                run_inference = stride_hit and ((is_local_fixture and not LOW_MEMORY) or now_inf >= self._next_inference_at)

                if run_inference:
                    self._last_inference_at = now_inf
                    # Run detector — distinguish real inference from failure/unavailability
                    t0 = time.time()
                    detections: List[Dict[str, Any]] = []
                    inference_error = False

                    if self.detector is None:
                        self.detector = get_detector_instance()
                    if self.detector.is_loaded:
                        try:
                            with _detector_lock:
                                detections = self.detector.detect(
                                    frame,
                                    low_light_enhance=True if self.night_mode else None,
                                )
                            self.last_detector_error = None
                            if self.last_error and self.last_error.startswith("Detector "):
                                self.last_error = None
                        except Exception as det_err:
                            inference_error = True
                            err_msg = _sanitize_error_message(str(det_err), self.source_uri)
                            self.last_detector_error = err_msg
                            self.last_error = f"Detector inference error: {err_msg}"
                            logger.warning(f"[DETECTOR] Inference error on {self.cam_id}: {err_msg}")
                    else:
                        self.last_detector_error = "Detector model not loaded"
                        if not is_local_fixture:
                            self.last_error = "Detector model not loaded"

                    # Deterministic fixture videos contain a high-saturation green
                    # subject. If the model is unavailable or produced no result
                    # for a fixture frame (without an inference crash), use the
                    # clearly-marked simulation fixture fallback.
                    if not detections and not inference_error and is_local_fixture:
                        hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
                        mask = cv2.inRange(hsv, np.array([35, 80, 80]), np.array([85, 255, 255]))
                        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                        for cnt in contours:
                            if cv2.contourArea(cnt) > 100:
                                bx, by, bw, bh = cv2.boundingRect(cnt)
                                x1, y1, x2, y2 = bx, by, bx + bw, by + bh
                                detections.append({
                                    "class_name": "person",
                                    "confidence": 0.92,
                                    "box": [x1, y1, x2, y2],
                                    "norm_box": [
                                        round(max(0.0, min(1.0, x1 / w)), 4),
                                        round(max(0.0, min(1.0, y1 / h)), 4),
                                        round(max(0.0, min(1.0, x2 / w)), 4),
                                        round(max(0.0, min(1.0, y2 / h)), 4),
                                    ],
                                    "box_px": [bx, by, bw, bh],
                                    "provenance": "simulation",
                                })

                    if is_local_fixture:
                        for detection in detections:
                            detection.setdefault("provenance", "fixture")
                    inf_elapsed_s = time.time() - t0
                    # Adaptive duty-cycle cooling: guarantee CPU headroom after slow ONNX passes
                    self._next_inference_at = time.time() + max(self.min_inference_interval, inf_elapsed_s * 1.5)

                    # Update object tracker in 0-100% image-plane coordinates
                    tracker_dets = _detections_to_tracker_input(detections, w, h)
                    active_tracks = self.tracker.update(tracker_dets)
                    with self._state_lock:
                        self.inference_latency_ms = round(inf_elapsed_s * 1000.0, 1)
                        self.last_detections = detections
                        self.last_tracks = active_tracks
                        self.last_updated_at = time.time()

                    # Evaluate active tracks against DB rules in isolated session
                    if active_tracks and not inference_error and self.running:
                        with self._state_lock:
                            current_frame_bytes = self.last_frame_bytes
                        db = self.session_factory()
                        try:
                            from .models import Camera
                            from .rule_engine import evaluate_weapon_threat_sync
                            camera = db.query(Camera).filter(Camera.id == self.cam_id).first()
                            if camera:
                                self.night_mode = bool(getattr(camera, "night", False))
                                for trk in active_tracks:
                                    evaluate_track_against_rules_sync(db, camera, trk, current_frame_bytes)
                                    if trk.class_name in ("knife", "scissors", "baseball bat", "weapon"):
                                        evaluate_weapon_threat_sync(
                                            db, camera,
                                            {"class_name": trk.class_name, "confidence": trk.confidence, "box": trk.box},
                                            track_id=trk.track_id,
                                            frame_bytes=current_frame_bytes
                                        )
                        except Exception as db_err:
                            logger.warning(f"[WORKER DB WARNING] Non-blocking DB/rule error on {self.cam_id}: {db_err}")
                            try:
                                db.rollback()
                            except Exception:
                                pass
                        finally:
                            db.close()

                frame_count += 1
                self.processed_frames += 1
                elapsed = time.time() - start_t
                if elapsed >= 1.0:
                    self.fps = round(frame_count / elapsed, 1)
                    frame_count = 0
                    start_t = time.time()

            except Exception as e:
                # Isolate failure to this frame (FR-1.4)
                logger.error(f"[WORKER ERROR] Processing frame failed on {self.cam_id}: {e}")
                time.sleep(0.02)

    def get_serialized_detections(self) -> List[Dict[str, Any]]:
        """Return latest tracked/detected objects normalized to 0-100% viewport coordinates."""
        weapon_classes = {"knife", "scissors", "baseball bat", "gun", "pistol", "rifle", "firearm", "weapon"}
        items: List[Dict[str, Any]] = []
        with self._state_lock:
            tracks = list(self.last_tracks)
            detections = list(self.last_detections)
        if tracks:
            for trk in tracks:
                bx, by, bw, bh = trk.box
                cname = (trk.class_name or "object").lower()
                is_watch = cname in weapon_classes
                prov = getattr(trk, "provenance", "detector") or "detector"
                prefix = "[SIM] " if prov in ("simulation", "fixture") else ""
                conf = float(getattr(trk, "confidence", 0.0) or 0.0)
                items.append({
                    "left": round(max(0.0, min(100.0, float(bx))), 2),
                    "top": round(max(0.0, min(100.0, float(by))), 2),
                    "w": round(max(0.0, min(100.0, float(bw))), 2),
                    "h": round(max(0.0, min(100.0, float(bh))), 2),
                    "class": cname,
                    "className": cname,
                    "score": round(conf, 3),
                    "trackId": trk.track_id,
                    "provenance": prov,
                    "watch": is_watch,
                    "label": f"{prefix}{cname.upper()} {trk.track_id} {conf:.2f}",
                })
            return items

        for det in detections:
            nb = det.get("norm_box")
            if isinstance(nb, (list, tuple)) and len(nb) == 4:
                x1, y1, x2, y2 = [float(v) * 100.0 for v in nb]
                cname = str(det.get("class_name", "object")).lower()
                is_watch = cname in weapon_classes
                prov = det.get("provenance", "detector") or "detector"
                prefix = "[SIM] " if prov in ("simulation", "fixture") else ""
                conf = float(det.get("confidence", 0.0) or 0.0)
                items.append({
                    "left": round(max(0.0, min(100.0, x1)), 2),
                    "top": round(max(0.0, min(100.0, y1)), 2),
                    "w": round(max(0.0, min(100.0, x2 - x1)), 2),
                    "h": round(max(0.0, min(100.0, y2 - y1)), 2),
                    "class": cname,
                    "className": cname,
                    "score": round(conf, 3),
                    "provenance": prov,
                    "watch": is_watch,
                    "label": f"{prefix}{cname.upper()} {conf:.2f}",
                })
        return items

    def stop(self):
        self.running = False
        self._stop_event.set()
        for thread in (self._capture_thread, self._process_thread):
            if thread and thread.is_alive() and thread is not threading.current_thread():
                thread.join(timeout=6)
                if thread.is_alive():
                    logger.warning("Worker %s still stopping", thread.name)
        with self.queue._lock:
            self.queue._queue.clear()
        with self._state_lock:
            self.last_frame_bytes = None
            self.last_detections = []
            self.last_tracks = []


class CameraStreamGenerator:
    """Procedural generator for demo scenes with DEMO watermark (FR-1.7)."""
    def __init__(self, cam_id: str, scene: str = "fence", is_night: bool = False):
        self.cam_id = cam_id
        self.scene = scene
        self.is_night = is_night
        self.width = 640
        self.height = 360
        self.frame_idx = 0
        self.tracker = ObjectTracker(cam_id)
        
        self.person_x = 100
        self.person_dir = 1
        self.vehicle_x = -150
        self.vehicle_active = False

    def generate_frame(self) -> Tuple[bytes, List[Dict]]:
        self.frame_idx += 1
        t = self.frame_idx * 0.05

        if self.is_night:
            img = np.zeros((self.height, self.width, 3), dtype=np.uint8)
            img[:, :] = (15, 30, 20)
            cv2.rectangle(img, (0, int(self.height * 0.45)), (self.width, self.height), (25, 45, 30), -1)
            noise = np.random.normal(0, 6, (self.height, self.width, 3)).astype(np.int16)
            img = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)
        else:
            img = np.zeros((self.height, self.width, 3), dtype=np.uint8)
            img[:int(self.height * 0.45), :] = (70, 50, 30)
            img[int(self.height * 0.45):, :] = (40, 60, 50)

        # Draw scene
        if self.scene == "gate":
            pts = np.array([[int(self.width * 0.3), self.height], [int(self.width * 0.7), self.height],
                            [int(self.width * 0.55), int(self.height * 0.45)], [int(self.width * 0.45), int(self.height * 0.45)]], np.int32)
            cv2.fillPoly(img, [pts], (30, 35, 40) if not self.is_night else (20, 35, 25))
            gate_color = (0, 180, 240) if not self.is_night else (80, 200, 120)
            cv2.line(img, (int(self.width * 0.35), int(self.height * 0.65)), (int(self.width * 0.65), int(self.height * 0.65)), gate_color, 4)
            cv2.rectangle(img, (int(self.width * 0.2), int(self.height * 0.4)), (int(self.width * 0.35), int(self.height * 0.7)), (60, 70, 80), -1)
            cv2.putText(img, "POST 02", (int(self.width * 0.22), int(self.height * 0.48)), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (200, 200, 200), 1)

        elif self.scene in ("fence", "night"):
            post_color = (80, 90, 100) if not self.is_night else (50, 100, 60)
            wire_color = (120, 130, 140) if not self.is_night else (80, 150, 90)
            for px in range(50, self.width, 90):
                cv2.line(img, (px, int(self.height * 0.4)), (px, int(self.height * 0.75)), post_color, 3)
            for wy in [0.45, 0.52, 0.60, 0.68]:
                cv2.line(img, (0, int(self.height * wy)), (self.width, int(self.height * wy)), wire_color, 1)

        fence_y = int(self.height * 0.70)
        cv2.line(img, (0, fence_y), (self.width, fence_y), (0, 0, 220) if (int(t * 2) % 2 == 0) else (0, 180, 255), 2)
        cv2.putText(img, "VIRTUAL FENCE TRIPWIRE (70%)", (10, fence_y - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 220, 255), 1)

        detections = []

        self.person_x += int(1.5 * self.person_dir)
        if self.person_x > self.width - 150:
            self.person_dir = -1
        elif self.person_x < 80:
            self.person_dir = 1

        py = int(self.height * 0.52)
        pw, ph = 26, 68
        p_color = (0, 220, 180) if not self.is_night else (100, 255, 150)
        
        cv2.circle(img, (self.person_x + pw // 2, py + 10), 8, p_color, -1)
        cv2.rectangle(img, (self.person_x + 5, py + 18), (self.person_x + pw - 5, py + 48), p_color, -1)
        cv2.line(img, (self.person_x + 8, py + 48), (self.person_x + 5, py + ph), p_color, 3)
        cv2.line(img, (self.person_x + pw - 8, py + 48), (self.person_x + pw - 5, py + ph), p_color, 3)
        
        cv2.rectangle(img, (self.person_x, py), (self.person_x + pw, py + ph), (0, 229, 184), 1)
        cv2.putText(img, "PERSON 0.93", (self.person_x, py - 6), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 229, 184), 1)

        detections.append({
            "class_name": "person",
            "confidence": 0.93,
            "box": [
                round((self.person_x / self.width) * 100.0, 1),
                round((py / self.height) * 100.0, 1),
                round((pw / self.width) * 100.0, 1),
                round((ph / self.height) * 100.0, 1),
            ],
            "provenance": "simulation",
        })

        # DEMO PROVENANCE WATERMARK
        cv2.rectangle(img, (self.width - 110, 10), (self.width - 10, 30), (0, 0, 180), -1)
        cv2.putText(img, "[DEMO SCENE]", (self.width - 105, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (255, 255, 255), 1)

        ts_str = time.strftime("%d/%m/%Y %H:%M:%S UTC")
        cv2.putText(img, f"{self.cam_id.upper()} · SIMULATED CCTV", (14, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1)
        cv2.putText(img, ts_str, (14, self.height - 15), cv2.FONT_HERSHEY_SIMPLEX, 0.40, (200, 255, 200) if self.is_night else (220, 220, 220), 1)

        success, buffer = cv2.imencode('.jpg', img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
        return (buffer.tobytes() if success else b""), detections


# Registry of generators and ingestion workers
generators: Dict[str, CameraStreamGenerator] = {}
workers: Dict[str, VideoCaptureWorker] = {}


@_serialized_lifecycle
def mark_camera_active(cam_id: str):
    """Clear a camera ID from the closed-camera registry when recreated or started."""
    cid_lower = cam_id.lower()
    with _workers_lock:
        _closed_cameras.discard(cam_id)
        _closed_cameras.discard(cid_lower)


def is_camera_active(cam_id: str) -> bool:
    """Return False once a camera has been explicitly cleaned up / deleted."""
    cid_lower = cam_id.lower()
    with _workers_lock:
        return cam_id not in _closed_cameras and cid_lower not in _closed_cameras


@_serialized_lifecycle
def get_or_create_worker(cam_id: str, source_uri: str) -> VideoCaptureWorker:
    cid_lower = cam_id.lower()
    to_stop = None
    with _workers_lock:
        _closed_cameras.discard(cam_id)
        _closed_cameras.discard(cid_lower)
        existing = workers.get(cam_id) or workers.get(cid_lower)
        if existing:
            if existing.source_uri == source_uri and existing.running:
                existing.last_view = time.monotonic()
                return existing
            to_stop = existing
            workers.pop(cam_id, None)
            workers.pop(cid_lower, None)

    if to_stop is not None:
        to_stop.stop()

    worker = VideoCaptureWorker(cam_id, source_uri)
    with _workers_lock:
        workers[cam_id] = worker
    worker.start()
    return worker


@_serialized_lifecycle
def stop_worker(cam_id: str):
    cid_lower = cam_id.lower()
    worker = None
    with _workers_lock:
        if cam_id in workers:
            worker = workers.pop(cam_id)
        elif cid_lower in workers:
            worker = workers.pop(cid_lower)
    if worker is not None:
        worker.stop()


@_serialized_lifecycle
def cleanup_camera_state(cam_id: str):
    """Stop worker, discard generator/tracker caches, and signal active MJPEG streams to exit."""
    cid_lower = cam_id.lower()
    stop_worker(cam_id)
    with _workers_lock:
        _closed_cameras.add(cam_id)
        _closed_cameras.add(cid_lower)
        generators.pop(cam_id, None)
        generators.pop(cid_lower, None)
        _standalone_trackers.pop(cam_id, None)
        _standalone_trackers.pop(cid_lower, None)


_standalone_detector: Optional[YOLODetector] = None
_standalone_trackers: Dict[str, ObjectTracker] = {}


@_serialized_lifecycle
def reap_idle_workers():
    idle_seconds = _setting("IBVAP_STREAM_IDLE_SECONDS", 15, 5, 3600)
    for cid, worker in list(workers.items()):
        with worker._state_lock:
            idle = not worker.viewers and time.monotonic() - worker.last_view >= idle_seconds
        if idle:
            stop_worker(cid)


def get_detector_instance() -> YOLODetector:
    global _standalone_detector
    if _standalone_detector is None:
        with _detector_lock:
            if _standalone_detector is None:
                _standalone_detector = YOLODetector()
    return _standalone_detector


def check_camera_health_and_tampering(
    frame: np.ndarray,
    last_frame: Optional[np.ndarray] = None,
    is_night: bool = False
) -> Optional[Dict[str, Any]]:
    """
    Automated OpenCV-based camera health & physical tamper detection (Review Section 3.1).
    Detects lens obstruction / blackout, camera defocus, and frozen video stream.
    Zero neural network overhead (<1.5 ms per check).
    """
    if frame is None or frame.size == 0:
        return {
            "tamper_detected": True,
            "tamper_type": "signal_loss",
            "detail": "Zero-byte frame or disconnected sensor link",
            "severity": "high"
        }

    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    mean_lum = float(np.mean(gray))
    lum_var = float(np.var(gray))

    # 1. Lens Obstruction / Spray Paint / Blackout / Heavy Glare
    if not is_night and (mean_lum < 10.0 or mean_lum > 248.0 or lum_var < 15.0):
        return {
            "tamper_detected": True,
            "tamper_type": "lens_obstruction",
            "detail": f"Lens obstructed, spray-painted, or covered (mean lum: {mean_lum:.1f}, variance: {lum_var:.1f})",
            "severity": "high"
        }
    elif is_night and (mean_lum < 2.0 or lum_var < 3.0):
        return {
            "tamper_detected": True,
            "tamper_type": "ir_illuminator_failure",
            "detail": f"Night vision illuminator failure / total optical darkness (mean: {mean_lum:.1f})",
            "severity": "high"
        }

    # 2. Camera Defocus / Mud on Lens (Laplacian edge density collapse)
    laplacian_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if not is_night and laplacian_var < 14.0 and lum_var > 40.0:
        return {
            "tamper_detected": True,
            "tamper_type": "camera_defocus",
            "detail": f"Severe camera defocus or blurred lens (Laplacian variance: {laplacian_var:.1f})",
            "severity": "med"
        }

    # 3. Stream Freeze / Video Pipeline Stall
    if last_frame is not None and last_frame.shape == frame.shape:
        diff = cv2.absdiff(frame, last_frame)
        if np.max(diff) == 0:
            return {
                "tamper_detected": True,
                "tamper_type": "stream_freeze",
                "detail": "Video stream frozen (identical consecutive frames detected)",
                "severity": "high"
            }

    return None


def check_motion_energy(
    frame: np.ndarray,
    last_frame: Optional[np.ndarray],
    threshold: float = 0.5
) -> Tuple[bool, float]:
    """
    Fast temporal frame differencing for motion-gated screening (Review Section 2.1).
    Skips expensive neural network inference when perimeter scene is completely static.
    """
    if last_frame is None or frame.shape != last_frame.shape:
        return True, 100.0

    gray1 = cv2.cvtColor(last_frame, cv2.COLOR_BGR2GRAY)
    gray2 = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    diff = cv2.absdiff(gray1, gray2)
    _, thresh = cv2.threshold(diff, 25, 255, cv2.THRESH_BINARY)
    motion_energy = float(np.sum(thresh > 0) / thresh.size) * 100.0
    return (motion_energy >= threshold), round(motion_energy, 2)



def _simulation_streams_enabled() -> bool:
    return (
        os.getenv("IBVAP_ENV", "development").lower() != "production"
        and os.getenv("IBVAP_ENABLE_SIMULATION", "false").lower() == "true"
    )


def get_camera_frame(cam_id: str) -> bytes:
    """Fetch an instantaneous single frame from active worker, RTSP ingest, or opt-in simulation."""
    cid_lower = cam_id.lower()
    with _workers_lock:
        if cam_id in _closed_cameras or cid_lower in _closed_cameras:
            return b""
        w = workers.get(cam_id) or workers.get(cid_lower)
    if w is not None:
        with w._state_lock:
            w.last_view = time.monotonic()
            return w.last_frame_bytes or b""

    # 2. Check if camera exists in DB with an rtsp_url
    try:
        from .database import SessionLocal
        from .models import Camera
        db = SessionLocal()
        try:
            cam = db.query(Camera).filter(Camera.id.in_([cam_id, cid_lower])).first()
            if cam and cam.online and cam.rtsp_url and cam.rtsp_url.strip():
                worker = get_or_create_worker(cam.id, cam.rtsp_url.strip())
                with worker._state_lock:
                    return worker.last_frame_bytes or b""
        finally:
            db.close()
    except Exception as db_err:
        logger.warning(f"DB lookup in get_camera_frame failed: {db_err}")

    if not _simulation_streams_enabled():
        return b""

    # 3. Opt-in simulation scenes only (disabled in normal production/dev operation)
    with _workers_lock:
        gen = generators.get(cid_lower)
        if gen is None:
            scene = "fence"
            is_night = False
            if "gate" in cid_lower:
                scene = "gate"
            elif "night" in cid_lower or cid_lower == "cam-3":
                scene = "night"
                is_night = True
            generators[cid_lower] = CameraStreamGenerator(cid_lower, scene=scene, is_night=is_night)
            gen = generators[cid_lower]

    frame_bytes, _ = gen.generate_frame()
    return frame_bytes


def step_single_frame(cam_id: str) -> Tuple[bytes, List[Dict], int]:
    """Read a worker frame when present. Synthetic simulation requires explicit opt-in."""
    with _workers_lock:
        worker = workers.get(cam_id) or workers.get(cam_id.lower())
    if worker is not None:
        with worker._state_lock:
            return worker.last_frame_bytes or b"", list(worker.last_detections), worker.processed_frames
    if not _simulation_streams_enabled():
        return b"", [], 0
    cid_lower = cam_id.lower()
    with _workers_lock:
        _closed_cameras.discard(cam_id)
        _closed_cameras.discard(cid_lower)
        if cid_lower not in generators:
            scene = "fence"
            is_night = False
            if "gate" in cid_lower or cid_lower == "cam-2":
                scene = "gate"
            elif "night" in cid_lower or cid_lower == "cam-3":
                scene = "night"
                is_night = True
            generators[cid_lower] = CameraStreamGenerator(cid_lower, scene=scene, is_night=is_night)
        gen = generators[cid_lower]
    frame_bytes, detections = gen.generate_frame()
    gen.last_detections = detections
    return frame_bytes, detections, gen.frame_idx


def process_single_frame(
    cam_id: str,
    frame_bytes: bytes,
    db: Any,
    camera: Optional[Any] = None,
    low_light: Optional[bool] = None,
    stateless: bool = False,
) -> Dict[str, Any]:
    """
    Synchronously ingest and process a single camera frame at a time.
    Executes YOLO detector, updates track state, evaluates fence rules,
    triggers alerts, and enriches with GIS terrain & tactical guidance.
    """
    start_time = time.time()
    nparr = np.frombuffer(frame_bytes, np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if frame is None:
        raise ValueError(f"Failed to decode image frame bytes for camera {cam_id}")

    h, w = frame.shape[:2]
    detector = get_detector_instance()
    detections: List[Dict[str, Any]] = []
    detector_available = True
    detector_error: Optional[str] = None

    # Health and Tamper check (Review Section 3.1)
    is_night_scene = getattr(camera, "night", False) if camera else False
    enhance_opt: Optional[bool] = low_light if low_light is not None else (True if is_night_scene else None)
    low_light_applied = False
    tamper_info = check_camera_health_and_tampering(frame, is_night=is_night_scene)
    if tamper_info and db and camera and not stateless:
        try:
            from .rule_engine import create_tamper_alert_sync
            create_tamper_alert_sync(db, camera, tamper_info, frame_bytes)
        except Exception as t_ex:
            print(f"[TAMPER WARNING] Non-blocking tamper alert error: {t_ex}")

    if detector.is_loaded:
        try:
            with _detector_lock:
                detections = detector.detect(frame, low_light_enhance=enhance_opt)
                low_light_applied = bool(getattr(detector, "last_low_light_applied", False))
        except Exception as det_err:
            detector_available = False
            detector_error = str(det_err)
            logger.warning(f"[DETECTOR] Inference error on {cam_id}: {det_err}")
    else:
        detector_available = False
        detector_error = "Detector model not loaded"

    # Tracker state (tracked in 0-100% image-plane coordinates matching FenceRule)
    tracker_inputs = _detections_to_tracker_input(detections, w, h)
    active_tracks = []
    if not stateless:
        with _workers_lock:
            if cam_id not in _standalone_trackers:
                _standalone_trackers[cam_id] = ObjectTracker(camera_id=cam_id)
            active_tracks = _standalone_trackers[cam_id].update(tracker_inputs)

    # Format output detections (associating active track IDs by IoU where matched)
    from .tracker import compute_iou
    formatted_detections: List[Dict[str, Any]] = []
    for d, td in zip(detections, tracker_inputs):
        box = d.get("box", [0, 0, 0, 0])
        x1, y1, x2, y2 = box
        norm_box = [
            round(max(0.0, min(1.0, x1 / w)), 4),
            round(max(0.0, min(1.0, y1 / h)), 4),
            round(max(0.0, min(1.0, x2 / w)), 4),
            round(max(0.0, min(1.0, y2 / h)), 4)
        ]
        matched_track_id = None
        td_box = td.get("box_xywh")
        if td_box and active_tracks:
            best_iou = 0.0
            for trk in active_tracks:
                if trk.class_name == d.get("class_name"):
                    iou = compute_iou(trk.box, td_box)
                    if iou > best_iou:
                        best_iou = iou
                        matched_track_id = trk.track_id
        formatted_detections.append({
            "class_name": d.get("class_name", "unknown"),
            "confidence": round(float(d.get("confidence", 0.0)), 3),
            "box": box,
            "normalized_box": norm_box,
            "track_id": matched_track_id,
            "provenance": d.get("provenance", "detector"),
        })

    # Evaluate rules across every active track in this frame (never abort on first match)
    alert_created = None
    if camera and active_tracks and detector_available:
        from .rule_engine import evaluate_track_against_rules_sync, evaluate_weapon_threat_sync
        for trk in active_tracks:
            alert = evaluate_track_against_rules_sync(db, camera, trk, frame_bytes)
            if alert and alert_created is None:
                alert_created = alert
            if trk.class_name in ("knife", "scissors", "baseball bat", "weapon"):
                w_alert = evaluate_weapon_threat_sync(
                    db, camera,
                    {"class_name": trk.class_name, "confidence": trk.confidence, "box": trk.box},
                    track_id=trk.track_id,
                    frame_bytes=frame_bytes
                )
                if w_alert and alert_created is None:
                    alert_created = w_alert

    elapsed_ms = round((time.time() - start_time) * 1000.0, 2)
    return {
        "cam_id": cam_id,
        "timestamp": start_time,
        "detections": formatted_detections,
        "num_detections": len(formatted_detections),
        "alert_triggered": alert_created is not None,
        "alert_id": alert_created.id if alert_created else None,
        "alert_type": alert_created.type if alert_created else None,
        "processing_time_ms": elapsed_ms,
        "detector_available": detector_available,
        "detector_error": detector_error,
        "detector_model": "YOLOv8s-Security-v8.2.0" if detector_available else "unavailable",
        "low_light_applied": low_light_applied,
        "tamper_status": tamper_info
    }


def get_camera_detections(cam_id: str) -> Dict[str, Any]:
    """Return latest worker detections/tracks and detector status for a camera."""
    cid_lower = cam_id.lower()
    with _workers_lock:
        worker = workers.get(cam_id) or workers.get(cid_lower)
    if worker:
        with worker._state_lock:
            fps = worker.fps
            latency_ms = worker.inference_latency_ms
            updated_at = worker.last_updated_at
        return {
            "camId": cam_id,
            "detections": worker.get_serialized_detections(),
            "fps": fps,
            "inferenceLatencyMs": latency_ms,
            "detectorAvailable": bool(worker.detector and worker.detector.is_loaded),
            "detectorError": worker.last_detector_error,
            "lastError": worker.last_error,
            "updatedAt": updated_at,
        }
    detector = _standalone_detector
    return {
        "camId": cam_id,
        "detections": [],
        "fps": 0.0,
        "inferenceLatencyMs": 0.0,
        "detectorAvailable": bool(detector and detector.is_loaded),
        "detectorError": None if (detector and detector.is_loaded) else "Detector model not loaded",
        "lastError": None,
        "updatedAt": 0.0,
    }


async def stream_mjpeg(cam_id: str, expires_at: Optional[float] = None):
    """Stream one worker's latest JPEG. Count subscriptions even during backpressure."""
    with _workers_lock:
        worker = workers.get(cam_id) or workers.get(cam_id.lower())
        if worker:
            with worker._state_lock:
                worker.viewers += 1
    try:
        while is_camera_active(cam_id) and (expires_at is None or time.time() < expires_at):
            if worker:
                if not worker.running:
                    break
                with worker._state_lock:
                    frame_bytes = worker.last_frame_bytes
            else:
                frame_bytes = await asyncio.to_thread(get_camera_frame, cam_id)
                with _workers_lock:
                    new_worker = workers.get(cam_id) or workers.get(cam_id.lower())
                    if new_worker is not None:
                        worker = new_worker
                        with worker._state_lock:
                            worker.viewers += 1
                if worker is None and not frame_bytes and not _simulation_streams_enabled():
                    break
            if frame_bytes:
                yield (b'--frame\r\nContent-Type: image/jpeg\r\n\r\n' + frame_bytes + b'\r\n')
            await asyncio.sleep(0.08)
    finally:
        if worker:
            with worker._state_lock:
                worker.viewers -= 1
                worker.last_view = time.monotonic()
