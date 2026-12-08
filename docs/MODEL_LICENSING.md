# Model Provenance, Licensing & Air-Gapped Weight Deployment

## 1. Application Code vs. Model Weights
The BorderGuard AI application source code (`frontend/` and `ibvap-backend/app/`) is licensed under the **Apache License 2.0** (`../LICENSE`).
Pre-trained neural network weights are external artifacts governed by their respective upstream licenses and **are NOT relicensed under Apache-2.0**.

## 2. Backend Object Detector (`ibvap-backend/yolo_weights.onnx`)
- **Format & I/O Contract:** ONNX float16 tensor `[1, 3, 640, 640]` -> `[1, 25200, 85]` (80 COCO classes, loaded by `YOLODetector` in `ibvap-backend/app/yolo_detector.py` via ONNX Runtime CPUExecutionProvider or OpenCV DNN).
- **Upstream License Notice (Action Required Before Closed Redistribution):**
  - Pre-trained YOLOv5/YOLOv8 weights published by Ultralytics are generally governed by **AGPL-3.0** (unless an Ultralytics Enterprise/Commercial License is obtained).
  - Because `YOLODetector` loads an interchangeable ONNX weight file via `model_path`, commercial or closed-source field deployments have two clean compliance paths:
    1. **Acquire an Ultralytics Commercial License** matching the redistribution scope, **or**
    2. **Swap `yolo_weights.onnx`** for an Apache-2.0 / MIT-licensed COCO/security ONNX export (for example YOLOX Apache-2.0 or RT-DETR Apache-2.0 exported to the compatible tensor/post-processing adapter) or cleanly trained domain weights owned by the deploying agency.
- **Registry Checksums:** Register verified SHA-256 checksums for every active `.onnx` artifact via `ibvap-backend/app/model_registry.py` (`POST /api/models/register`) prior to field activation.

## 3. Browser Fallback Detector (`@tensorflow/tfjs` + `@tensorflow-models/coco-ssd`)
- **Upstream License:** Both `@tensorflow/tfjs` and `@tensorflow-models/coco-ssd` (`lite_mobilenet_v2`) are released under **Apache License 2.0**.
- **Air-Gapped / Offline Deployment:** By default, `coco-ssd` fetches model shards from Google/TFHub CDNs in the browser. For isolated border-outpost LANs without internet egress:
  1. Mirror the `lite_mobilenet_v2` `model.json` and binary weight shards onto the site static server (e.g., `frontend/public/models/coco-ssd/model.json`).
  2. Set `VITE_TFJS_MODEL_URL=/models/coco-ssd/model.json` before running `npm run build` (`frontend/src/services/aiDetection.ts` passes `modelUrl` to `cocoSsd.load`).

## 4. Safety & Ethics Guardrail
- `classify_person_attire` in `ibvap-backend/app/yolo_detector.py` intentionally returns a neutral `"person_type": "unknown"` with `is_friendly: false` so clothing colour or texture never suppresses or auto-escalates alerts.
- Watchlist entries remain human-review reference cards (`referenceOnly: true`); biometric identification requires explicit compliance review and opt-in governance.
