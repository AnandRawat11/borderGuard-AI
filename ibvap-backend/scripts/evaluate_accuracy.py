"""
Reproducible Detection Accuracy & Low-Light Preprocessing Evaluator (PRD F03, F08, Section 6).

Compares raw vs. LAB-CLAHE preprocessed YOLODetector inference on a labeled image
manifest (JSON list of {"path": "...", "labels": ["person", "car", ...]}) OR runs the
built-in negative low-light noise stress test when no external dataset is supplied.

Usage:
    python scripts/evaluate_accuracy.py
    python scripts/evaluate_accuracy.py --manifest path/to/labels.json --conf 0.35
"""
import argparse
import json
import os
import statistics
import sys
import time
from typing import Dict, List, Any

import cv2
import numpy as np

BACKEND_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_ROOT not in sys.path:
    sys.path.insert(0, BACKEND_ROOT)

from app.yolo_detector import YOLODetector, preprocess_low_light_frame

EVAL_CLASSES = {"person", "bicycle", "car", "motorcycle", "bus", "truck"}


def evaluate_manifest(detector: YOLODetector, samples: List[Dict[str, Any]], *, low_light: bool) -> Dict[str, Any]:
    tp = fp = fn = 0
    latencies_ms: List[float] = []

    for item in samples:
        frame = item["frame"]
        expected = [c.lower() for c in item.get("labels", [])]
        t0 = time.perf_counter()
        dets = detector.detect(frame, low_light_enhance=low_light)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        predicted = [d["class_name"].lower() for d in dets if d["class_name"].lower() in EVAL_CLASSES]
        remaining_exp = list(expected)
        for cls_name in predicted:
            if cls_name in remaining_exp:
                tp += 1
                remaining_exp.remove(cls_name)
            else:
                fp += 1
        fn += len(remaining_exp)

    precision = round(tp / (tp + fp), 4) if (tp + fp) > 0 else None
    recall = round(tp / (tp + fn), 4) if (tp + fn) > 0 else None
    mean_ms = round(statistics.mean(latencies_ms), 2) if latencies_ms else 0.0
    return {
        "samples": len(samples),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "false_positive_rate": round(fp / max(1, len(samples)), 4),
        "precision": precision,
        "recall": recall,
        "mean_latency_ms": mean_ms,
    }


def run_builtin_low_light_stress(detector: YOLODetector) -> Dict[str, Any]:
    rng = np.random.default_rng(123)
    base = np.full((360, 640, 3), 20, dtype=np.uint8)
    cv2.rectangle(base, (0, 180), (640, 360), (28, 32, 30), -1)
    samples = []
    contrast_raw = []
    contrast_clahe = []
    for _ in range(30):
        noisy = np.clip(base.astype(np.float32) + rng.normal(0, 8.0, base.shape), 0, 255).astype(np.uint8)
        samples.append({"frame": noisy, "labels": []})
        contrast_raw.append(float(np.std(cv2.cvtColor(noisy, cv2.COLOR_BGR2GRAY))))
        enhanced, _ = preprocess_low_light_frame(noisy, force=False)
        contrast_clahe.append(float(np.std(cv2.cvtColor(enhanced, cv2.COLOR_BGR2GRAY))))

    raw_res = evaluate_manifest(detector, samples, low_light=False)
    clahe_res = evaluate_manifest(detector, samples, low_light=True)
    return {
        "mode": "builtin_low_light_negative_stress",
        "raw_contrast_std": round(statistics.mean(contrast_raw), 2),
        "clahe_contrast_std": round(statistics.mean(contrast_clahe), 2),
        "raw": raw_res,
        "clahe": clahe_res,
    }


def main():
    parser = argparse.ArgumentParser(description="Evaluate IBVAP YOLODetector accuracy (raw vs low-light CLAHE).")
    parser.add_argument("--manifest", help="JSON manifest of [{path, labels}]", default=None)
    parser.add_argument("--conf", type=float, default=0.35, help="Detection confidence threshold")
    args = parser.parse_args()

    detector = YOLODetector(conf_thresh=args.conf)
    if not detector.is_loaded:
        raise RuntimeError("YOLODetector weights failed to load")

    if args.manifest:
        with open(args.manifest, "r", encoding="utf-8") as fh:
            raw_items = json.load(fh)
        loaded = []
        base_dir = os.path.dirname(os.path.abspath(args.manifest))
        for row in raw_items:
            img_path = row["path"] if os.path.isabs(row["path"]) else os.path.join(base_dir, row["path"])
            frame = cv2.imread(img_path)
            if frame is not None:
                loaded.append({"frame": frame, "labels": row.get("labels", [])})
        if not loaded:
            raise ValueError("No readable images found in manifest")
        report = {
            "mode": "labeled_manifest",
            "manifest": os.path.abspath(args.manifest),
            "raw": evaluate_manifest(detector, loaded, low_light=False),
            "clahe": evaluate_manifest(detector, loaded, low_light=True),
        }
    else:
        report = run_builtin_low_light_stress(detector)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
