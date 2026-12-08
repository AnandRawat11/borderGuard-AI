# Observed Benchmarks & Transparent Cost Model

## 1. Single-Stream CPU Threading & Throughput (`YOLODetector`)

Measured locally against `ibvap-backend/app/yolo_detector.py` + `ibvap-backend/yolo_weights.onnx` (`[1, 3, 640, 640]` float16 ONNX, `3` warmup frames + `20` timed runs per configuration on Windows 11, AMD64 `12` logical CPUs, Python `3.12.8`, ONNX Runtime `CPUExecutionProvider`):

| `IBVAP_ORT_THREADS` | Mean Inference (ms) | p95 Inference (ms) | Throughput (FPS) | PRD Section 6 (`>= 10 FPS`) |
| :--- | :---: | :---: | :---: | :--- |
| `2` | `153.36 ms` | `199.62 ms` | `6.52 FPS` | Below target |
| **`4` (New Default)** | **`87.77 ms`** | **`93.41 ms`** | **`11.39 FPS`** | **Meets target (`>= 10 FPS`)** |
| `6` | `82.52 ms` | `87.85 ms` | `12.12 FPS` | Meets target |

*(Note: `YOLODetector` now defaults `IBVAP_ORT_THREADS` to `min(4, max(2, cpu_count))` instead of `2` so standard multi-core edge hosts sustain `> 10 FPS` per stream without manual env tuning.)*

---

## 2. Two-Stream Concurrent End-to-End Pipeline (`VideoCaptureWorker`)

Measured over `5.10 s` wall clock running two simultaneous `VideoCaptureWorker` instances (`cam-e2e-1` ingesting `fixtures/test_crossing.mp4`, `cam-e2e-2` ingesting a darkened/noisy stream copy, `IBVAP_ORT_THREADS=4`, `IBVAP_INFERENCE_STRIDE=2`, SQLite alert persistence + SHA-256 ledger active):

| Stream Worker | Processed Frames | Reported Stream FPS | Inference Latency | Queue Telemetry (`maxsize=20`) | Worker Errors |
| :--- | :---: | :---: | :---: | :--- | :--- |
| `cam-e2e-1` (`fixture`) | `41` | **`15.5 FPS`** | `121.4 ms` | `128` enqueued, `67` stale-dropped | `None` |
| `cam-e2e-2` (`dark/noise`) | `49` | **`15.9 FPS`** | `106.3 ms` | `69` enqueued, `4` stale-dropped | `None` |

- **End-to-End Persisted Alerts:** `1` real `Alert` record written to SQLite through `ObjectTracker -> rule_engine -> EvidenceAsset + LedgerRecord`.
- **Total Resident Process Memory (`WorkingSet64`):** **`388.13 MB`** for Python + FastAPI/SQLAlchemy + two concurrent ONNX sessions.

---

## 3. Low-Light Preprocessing Evaluation (`evaluate_accuracy.py`)

Measured with `python scripts/evaluate_accuracy.py` on `30` severe underexposed noisy negative frames (`mean luma ~24`, Gaussian sigma `8.0`, ground truth `0` objects):

| Mode | Frame Contrast (Gray Std Dev) | False Positives (`30` frames) | Mean Latency (`4` ORT threads) |
| :--- | :---: | :---: | :---: |
| **Raw (`low_light_enhance=False`)** | `7.64` | `0 / 30` (`FPR = 0.0`) | `85.8 ms` |
| **LAB CLAHE (`low_light_enhance=True`)** | **`16.70`** (`+118.6%`) | **`0 / 30` (`FPR = 0.0`)** | `95.03 ms` (`+9.23 ms`) |

- **Honest Accuracy Boundary:** Repo ships synthetic `test_crossing.mp4` (non-photorealistic stickman geometry, detected via HSV fixture fallback rather than COCO human weights). Real-world night CCTV **Precision / Recall** delta (`raw` vs `CLAHE`) requires authorized labeled field frames and can be measured reproducibly with:
  ```bash
  python scripts/evaluate_accuracy.py --manifest path/to/labeled_frames.json
  ```

---

## 4. Transparent Pilot & Edge Cost Model (INR + USD)

### A. Single 4-Camera On-Premises Edge Node (Measured Sizing Basis)
| Item | Specification / Assumption | Est. Cost (INR) | Notes |
| :--- | :--- | :---: | :--- |
| **Edge Compute Node** | Compact Mini-PC (`6-core / 12-thread CPU, 16 GB RAM, 512 GB NVMe`, ~`35W–45W` avg load) | **₹42,000 – ₹55,000** (One-time CapEx) | Supports 2 streams comfortably (`~388 MB` RSS measured for 2 workers) or 4 streams with `stride=2` / motion gating; GPU/NPU needed if >4 HD streams at full FPS |
| **Electricity / Power** | `45W × 24h × 30d = 32.4 kWh/mo @ ₹8/kWh` | **₹260 / mo** (`₹3,120 / yr`) | Hardware power only; excludes camera PoE switch (~15–25W) |
| **Storage & Retention** | Built-in `512 GB NVMe` (`~120 KB/snapshot`, `90-day` FIFO purge) | **₹0 / mo** | Optional external NAS/S3 backup adds `₹150–₹400/mo` |
| **Software & Model License** | BorderGuard AI code (`Apache-2.0`); swap `yolo_weights.onnx` for Apache-2.0/MIT export (`YOLOX`/`RT-DETR`) or purchase Ultralytics Commercial License | **₹0** (OSS swap) or **Commercial quote** | See `docs/MODEL_LICENSING.md` before commercial redistribution |
| **Maintenance & Ops** | Estimated 10% annual hardware/patch reserve | **~₹5,000 / yr** | Assumes existing compatible ONVIF/RTSP CCTV cameras reused |

### B. Cloud VM Option (Remote Multi-Site Pilot, USD)
| Component | Sizing | Est. Monthly Cost (USD) | Notes |
| :--- | :--- | :---: | :--- |
| **App + Worker VM** | `4 vCPU / 8 GB RAM` Linux VM | **\$48 – \$65 / mo** | `$5–$7/mo` `512 MB` starter containers cannot safely host 2+ ONNX workers (`388 MB` RSS measured) |
| **Managed PostgreSQL + Object Storage** | `10 GB DB` + `50 GB S3 snapshots` | **\$16 – \$23 / mo** | — |
| **Static Frontend CDN** | Vite bundle (`Vercel` / `Netlify` / `nginx`) | **\$0 – \$20 / mo** | Zero backend inference load on frontend host |
| **Total Monthly Cloud Pilot** | — | **~ \$64 – \$108 / mo** | — |

### C. Check Against PRD Section 7 (`100-Camera` Discussion Example)
- PRD Section 7 cites an illustrative arithmetic scenario (`INR 11.2 lakh` Year 1 / `INR 2.2 lakh` subsequent annual vs `INR 18 lakh/yr` commercial baseline, assuming `10 cameras per GPU`).
- **Important Evidence Boundary:** Only **2 concurrent CPU streams** have been benchmarked end-to-end here (`15.5–15.9 FPS` with `stride=2`). The `10-cameras-per-GPU` density and `100-camera` TCO figures remain **untested arithmetic projections** until a physical GPU host + 10 real RTSP streams are load-tested.
