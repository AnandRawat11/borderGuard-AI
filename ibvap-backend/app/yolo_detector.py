"""
YOLOv8/YOLOv5 ONNX Detection Module for IBVAP Backend (PRD v2.0 FR-3).
Supports ONNX Runtime and OpenCV DNN for COCO object classes with tensor
post-processing, Non-Maximum Suppression (NMS), and bounding-box scaling.
Verified against ``yolo_weights.onnx`` (float16 input [1, 3, 640, 640],
float16 output [1, 25200, 85], 80 COCO classes).
"""
import cv2
import numpy as np
import os
from typing import List, Dict, Any, Optional, Tuple

try:
    cv2.setNumThreads(1)
except Exception:
    pass

try:
    from .analytics_config import (
        WEAPON_POTENTIAL_THRESHOLD,
        LOW_LIGHT_ENHANCE_ENABLED,
        LOW_LIGHT_LUMA_THRESHOLD,
        LOW_LIGHT_CLAHE_CLIP,
    )
except ImportError:
    try:
        from analytics_config import (
            WEAPON_POTENTIAL_THRESHOLD,
            LOW_LIGHT_ENHANCE_ENABLED,
            LOW_LIGHT_LUMA_THRESHOLD,
            LOW_LIGHT_CLAHE_CLIP,
        )
    except ImportError:
        WEAPON_POTENTIAL_THRESHOLD = 0.35
        LOW_LIGHT_ENHANCE_ENABLED = False
        LOW_LIGHT_LUMA_THRESHOLD = 65.0
        LOW_LIGHT_CLAHE_CLIP = 2.0

CLASSES = [
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier",
    "toothbrush"
]

ANIMAL_CLASSES = {
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"
}

TARGET_CLASSES = set(CLASSES)


def classify_person_attire(crop: np.ndarray) -> Dict[str, Any]:
    """
    Return neutral attire metadata for a person crop.

    SAFETY NOTE: Clothing colour/texture is NOT a reliable indicator of
    identity, role, or intent.  This function does NOT label anyone as
    "friendly" or "suspicious" and its output MUST NOT be used to suppress
    or escalate perimeter alerts.  All detections are preserved for human
    review under a neutral ``"unknown"`` person_type.
    """
    return {
        "person_type": "unknown",
        "is_friendly": False,
        "uniform_pattern": "unknown",
        "camo_score": 0.0,
        "texture_var": 0.0,
    }


def preprocess_low_light_frame(
    frame: np.ndarray,
    *,
    force: bool = False,
    luma_threshold: Optional[float] = None,
    clip_limit: Optional[float] = None,
) -> Tuple[np.ndarray, bool]:
    """
    Apply adaptive LAB-space CLAHE contrast enhancement when mean frame luminance
    falls below ``luma_threshold`` (or unconditionally when ``force=True``).
    Returns ``(processed_frame, applied)``.
    """
    if frame is None or frame.size == 0:
        return frame, False
    thresh = LOW_LIGHT_LUMA_THRESHOLD if luma_threshold is None else float(luma_threshold)
    clip = LOW_LIGHT_CLAHE_CLIP if clip_limit is None else float(clip_limit)

    lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    mean_luma = float(np.mean(l_chan))
    if not force and mean_luma >= thresh:
        return frame, False

    clahe = cv2.createCLAHE(clipLimit=max(0.5, clip), tileGridSize=(8, 8))
    l_enhanced = clahe.apply(l_chan)
    merged = cv2.merge((l_enhanced, a_chan, b_chan))
    enhanced_bgr = cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
    return enhanced_bgr, True


class YOLODetector:
    def __init__(self, model_path: str = None, conf_thresh: float = 0.35, nms_thresh: float = 0.45):
        self.conf_thresh = conf_thresh
        self.nms_thresh = nms_thresh
        self.session = None
        self.net = None
        self.is_loaded = False
        self.last_low_light_applied = False

        if not model_path:
            env_model_path = (os.getenv("IBVAP_DETECTOR_MODEL_PATH") or os.getenv("IBVAP_MODEL_PATH") or "").strip()
            if env_model_path:
                model_path = env_model_path
            else:
                candidate_paths = [
                    os.path.join(os.path.dirname(__file__), "..", "yolo_weights.onnx"),
                    os.path.join(os.path.dirname(__file__), "yolo_weights.onnx"),
                ]
                for p in candidate_paths:
                    if os.path.exists(p):
                        model_path = p
                        break

        self.model_path = model_path
        if not model_path or not os.path.isfile(model_path):
            import logging
            logging.getLogger(__name__).error("YOLO weights missing at %s", model_path or "default model path")
            return

        if model_path and os.path.exists(model_path):
            try:
                import onnxruntime as ort
                opts = ort.SessionOptions()
                opts.log_severity_level = 3
                opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                # Disable large CPU arena pre-allocation so small containers (e.g. 512MB) stay within RAM limits
                opts.enable_cpu_mem_arena = False
                opts.enable_mem_pattern = False
                # Keep CPU threading strictly bounded so multi-camera or fallback inference never pegs 100% CPU
                max_safe_threads = max(2, (os.cpu_count() or 2) // 2)
                configured_threads = int(os.getenv("IBVAP_ORT_THREADS", str(min(2, max_safe_threads))))
                opts.intra_op_num_threads = max(1, min(configured_threads, max_safe_threads))
                opts.inter_op_num_threads = 1
                self.session = ort.InferenceSession(
                    model_path,
                    sess_options=opts,
                    providers=['CPUExecutionProvider'],
                )
                self.is_loaded = True
            except Exception as e:
                try:
                    self.net = cv2.dnn.readNetFromONNX(model_path)
                    self.is_loaded = True
                except Exception as ex:
                    print(f"[YOLO] Could not load model from {model_path}: {ex}")

    def detect(self, frame: np.ndarray, low_light_enhance: Optional[bool] = None) -> List[Dict[str, Any]]:
        """
        Detect objects in a BGR frame using neural ONNX inference.
        Returns list of detections with:
          - class_name (str)
          - confidence (float 0.0-1.0)
          - box: [x1, y1, x2, y2] in image pixels
          - norm_box: [norm_x1, norm_y1, norm_x2, norm_y2] (0.0 to 1.0)
          - box_px: [x, y, w, h] in image pixels
        """
        if frame is None or frame.size == 0:
            raise ValueError("detect() received an empty or None frame")
        if not self.is_loaded:
            raise RuntimeError("YOLODetector model is not loaded; cannot run inference")

        h, w = frame.shape[:2]

        # Input pre-processing (640x640)
        resized = cv2.resize(frame, (640, 640))
        enhance_flag = LOW_LIGHT_ENHANCE_ENABLED if low_light_enhance is None else bool(low_light_enhance)
        self.last_low_light_applied = False
        if enhance_flag:
            resized, self.last_low_light_applied = preprocess_low_light_frame(resized, force=False)
        blob = cv2.dnn.blobFromImage(resized, 1 / 255.0, (640, 640), swapRB=True, crop=False)

        if self.session is not None:
            try:
                input_meta = self.session.get_inputs()[0]
                input_name = input_meta.name
                if "float16" in input_meta.type:
                    blob = blob.astype(np.float16)
                outputs = self.session.run(None, {input_name: blob})[0]
            except Exception as err:
                raise RuntimeError(f"ONNX Runtime inference failed: {err}") from err
        elif self.net is not None:
            try:
                self.net.setInput(blob)
                outputs = self.net.forward()
            except Exception as err:
                raise RuntimeError(f"OpenCV DNN inference failed: {err}") from err
        else:
            raise RuntimeError("YOLODetector has no active inference backend")

        # Convert to float32 numpy array
        outputs = outputs.astype(np.float32, copy=False)

        boxes = []
        confidences = []
        class_ids = []

        x_factor = w / 640.0
        y_factor = h / 640.0

        # Handle batch dimension
        if len(outputs.shape) == 3:
            outputs = outputs[0]

        weapon_cnames = {"knife", "scissors", "baseball bat", "fork", "spoon", "weapon"}
        weapon_thresh = min(self.conf_thresh, 0.25) if self.conf_thresh >= 0.30 else min(self.conf_thresh, 0.20)
        num_classes = len(CLASSES)

        # Format 1: YOLOv5 [25200, 85] (cx, cy, bw, bh, obj_conf, 80_classes)
        if outputs.shape[-1] == 85:
            cand_mask = outputs[:, 4] >= 0.20
            cand_rows = outputs[cand_mask]
            if cand_rows.size > 0:
                cls_scores_mat = cand_rows[:, 5:]
                max_idxs = np.argmax(cls_scores_mat, axis=1)
                row_range = np.arange(len(cand_rows))
                total_confs = cand_rows[:, 4] * cls_scores_mat[row_range, max_idxs]
                surv_mask = total_confs >= weapon_thresh
                for row, cid_np, conf_np in zip(
                    cand_rows[surv_mask], max_idxs[surv_mask], total_confs[surv_mask]
                ):
                    max_idx = int(cid_np)
                    total_conf = float(conf_np)
                    cname = CLASSES[max_idx] if max_idx < num_classes else "object"
                    effective_thresh = weapon_thresh if cname in weapon_cnames else self.conf_thresh
                    if total_conf < effective_thresh:
                        continue
                    if TARGET_CLASSES and cname not in TARGET_CLASSES:
                        continue
                    cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
                    left = max(0, min(int((cx - 0.5 * bw) * x_factor), w - 1))
                    top = max(0, min(int((cy - 0.5 * bh) * y_factor), h - 1))
                    width = max(1, min(int(bw * x_factor), w - left))
                    height = max(1, min(int(bh * y_factor), h - top))
                    # Filter full-frame wall/background hallucinations with moderate confidence
                    if (width * height) > 0.80 * (w * h) and total_conf < 0.65:
                        continue

                    boxes.append([left, top, width, height])
                    confidences.append(total_conf)
                    class_ids.append(max_idx)

        # Format 2: YOLOv8 [84, 8400] or transposed [8400, 84] (cx, cy, bw, bh, 80_classes)
        else:
            if outputs.ndim == 2 and outputs.shape[0] == 84 and outputs.shape[1] != 84:
                outputs = outputs.T
            if outputs.size > 0:
                cls_scores_mat = outputs[:, 4:]
                max_idxs = np.argmax(cls_scores_mat, axis=1)
                row_range = np.arange(len(outputs))
                confs = cls_scores_mat[row_range, max_idxs]
                surv_mask = confs >= weapon_thresh
                for row, cid_np, conf_np in zip(
                    outputs[surv_mask], max_idxs[surv_mask], confs[surv_mask]
                ):
                    max_idx = int(cid_np)
                    conf = float(conf_np)
                    cname = CLASSES[max_idx] if max_idx < num_classes else "object"
                    effective_thresh = weapon_thresh if cname in weapon_cnames else self.conf_thresh
                    if conf < effective_thresh:
                        continue
                    if TARGET_CLASSES and cname not in TARGET_CLASSES:
                        continue
                    cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
                    left = max(0, min(int((cx - 0.5 * bw) * x_factor), w - 1))
                    top = max(0, min(int((cy - 0.5 * bh) * y_factor), h - 1))
                    width = max(1, min(int(bw * x_factor), w - left))
                    height = max(1, min(int(bh * y_factor), h - top))
                    if (width * height) > 0.80 * (w * h) and conf < 0.65:
                        continue

                    boxes.append([left, top, width, height])
                    confidences.append(conf)
                    class_ids.append(max_idx)

        if not boxes:
            return []

        # Apply Non-Maximum Suppression
        indices = cv2.dnn.NMSBoxes(boxes, confidences, min(self.conf_thresh, 0.20), self.nms_thresh)
        if len(indices) == 0:
            return []

        results = []
        for idx in indices:
            i = idx[0] if isinstance(idx, (list, tuple, np.ndarray)) else idx
            box_px = boxes[i]
            conf = confidences[i]
            cid = class_ids[i]
            cname = CLASSES[cid] if cid < len(CLASSES) else "object"

            x1 = box_px[0]
            y1 = box_px[1]
            x2 = box_px[0] + box_px[2]
            y2 = box_px[1] + box_px[3]
            norm_box = [
                round(max(0.0, min(1.0, x1 / w)), 4),
                round(max(0.0, min(1.0, y1 / h)), 4),
                round(max(0.0, min(1.0, x2 / w)), 4),
                round(max(0.0, min(1.0, y2 / h)), 4)
            ]

            is_animal = cname in ANIMAL_CLASSES
            # NOTE: Box aspect ratio alone is not a reliable indicator of
            # posture.  ``is_crawling`` is kept as a metadata flag for
            # optional downstream display but MUST NOT be used to auto-
            # escalate alert severity or label a person as a threat.
            is_crawling = False

            det_item = {
                "class_name": cname,
                "class_id": cid,
                "confidence": round(float(conf), 3),
                "box": [x1, y1, x2, y2],
                "norm_box": norm_box,
                "box_px": box_px,
                "is_animal": is_animal,
                "is_crawling": is_crawling,
                "provenance": "detector",
            }

            if cname == "person":
                crop = frame[max(0, y1):min(h, y2), max(0, x1):min(w, x2)]
                attire = classify_person_attire(crop)
                det_item.update(attire)

            results.append(det_item)

        return results
