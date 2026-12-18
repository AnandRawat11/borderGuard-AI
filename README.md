# BorderGuard AI

**Autonomous Border Surveillance, Edge Video Analytics & Tamper-Evident Command Platform**

BorderGuard AI is a locally deployable, software-first video analytics and perimeter command system built on the **IBVAP** (*Intelligent Border Video Analytics Platform*) core engine. It transforms standard IP/RTSP cameras, local hardware webcams, video fixtures, and uploaded video files into a real-time threat-detection, virtual-fence enforcement, encrypted evidence, and operator triage workspace — without requiring proprietary smart cameras or continuous cloud connectivity.

> **Engineering Note:** Internal configuration prefixes (`IBVAP_*`), SQLite defaults (`ibvap.db`), and backend package identifiers (`ibvap-backend`) retain the underlying **IBVAP** engine identifier for backward compatibility across APIs, databases, and environment variables.

---

## Table of Contents

- [1. Overview & Key Capabilities](#1-overview--key-capabilities)
- [2. System Architecture](#2-system-architecture)
  - [2.1 High-Level Component Architecture](#21-high-level-component-architecture)
  - [2.2 Video Ingestion & Analytics Pipeline](#22-video-ingestion--analytics-pipeline)
  - [2.3 Hybrid Server + Browser AI Inference](#23-hybrid-server--browser-ai-inference)
- [3. Technology Stack](#3-technology-stack)
- [4. Repository Structure](#4-repository-structure)
- [5. Core Modules & Workflows](#5-core-modules--workflows)
  - [5.1 Virtual Fence Tripwires & Behavioral Rules](#51-virtual-fence-tripwires--behavioral-rules)
  - [5.2 Multi-Object Tracking & Deduplication](#52-multi-object-tracking--deduplication)
  - [5.3 Temporal Weapon Verification & Secondary Classification](#53-temporal-weapon-verification--secondary-classification)
  - [5.4 Camera Health & Anti-Tamper Diagnostics](#54-camera-health--anti-tamper-diagnostics)
  - [5.5 Agent37 / LLM Incident Investigation & Briefings](#55-agent37--llm-incident-investigation--briefings)
  - [5.6 Terrain Enrichment & Tactical Recommendations](#56-terrain-enrichment--tactical-recommendations)
  - [5.7 Watchlist References & Site Feature Controls](#57-watchlist-references--site-feature-controls)
- [6. Security, Cryptography & Multi-Site Tenancy](#6-security-cryptography--multi-site-tenancy)
- [7. Database Schema & Persistence](#7-database-schema--persistence)
- [8. Frontend Command Console & Landing Experience](#8-frontend-command-console--landing-experience)
- [9. API Reference Summary](#9-api-reference-summary)
- [10. Configuration & Environment Variables](#10-configuration--environment-variables)
- [11. Installation & Quick Start](#11-installation--quick-start)
  - [11.1 Linux / macOS](#111-linux--macos)
  - [11.2 Windows (PowerShell)](#112-windows-powershell)
  - [11.3 PostgreSQL / Supabase Setup](#113-postgresql--supabase-setup)
  - [11.4 Docker Deployment](#114-docker-deployment)
- [12. Testing & Verification](#12-testing--verification)
- [13. Companion Documentation & License](#13-companion-documentation--license)

---

## 1. Overview & Key Capabilities

BorderGuard AI addresses four core operational challenges in perimeter and border security:

1. **Zero-Hardware Retrofit:** Connects to commodity RTSP streams, local browser webcams, looping MP4/fixture files, and uploaded recordings.
2. **Real-Time Bounded Ingestion:** Uses a drop-oldest `BoundedFrameQueue` (default depth `30`) so network jitter never causes unbounded memory growth or stale buffered video lag.
3. **Noise-Resistant Alerting:** Combines YOLOv8/YOLOv5 ONNX inference, persistent IoU/centroid tracking, spatial-temporal fingerprint deduplication, animal-class filtering, and multi-frame temporal weapon verification to cut transient false alarms.
4. **Tamper-Evident Evidence & Auditability:** Encrypts sensitive alert details, snapshots, evidence assets, watchlist references, and external AI API keys at rest with **AES-256-GCM**, while chaining alerts into a **SHA-256 append-only hash ledger**.

### Implemented Feature Matrix

| Capability | Summary | Authoritative Location |
|---|---|---|
| **Multi-Source Video Ingestion** | RTSP over TCP (`ffmpeg`), recorded fixtures (`test_crossing.mp4`), local webcams, & uploaded video files | `ibvap-backend/app/video_stream.py`, `frontend/src/components/CameraGrid/CameraGrid.tsx` |
| **Dual-Tier AI Detection** | Backend YOLOv8/YOLOv5 ONNX Runtime (`yolo_weights.onnx`) + Browser TensorFlow.js `coco-ssd` (`mobilenet_v2`) | `ibvap-backend/app/yolo_detector.py`, `frontend/src/services/aiDetection.ts` |
| **Object Tracking & Dedup** | Per-camera `ObjectTracker` with IoU/centroid matching, velocity/direction vectors, dwell timer & lost-track TTL | `ibvap-backend/app/tracker.py`, `ibvap-backend/app/rule_engine.py` |
| **Virtual Fence Rules** | Image-plane percentage (`0–100%`) tripwires, polygon zones & loiter zones with direction/class filters & cooldowns | `ibvap-backend/app/rule_engine.py`, `ibvap-backend/app/models.py` |
| **Temporal Weapon Verification** | Rolling verification buffer (`2.0s` default), latching cooldown & optional secondary ONNX classifier hook | `ibvap-backend/app/weapon_verifier.py`, `ibvap-backend/app/secondary_classifier.py` |
| **Camera Tamper Screening** | Sub-1.5 ms OpenCV checks for signal loss, lens obstruction, IR failure, defocus (Laplacian variance) & stream freeze | `ibvap-backend/app/video_stream.py` |
| **Tamper-Evident Ledger & Vault** | AES-256-GCM encrypted snapshots/details + SHA-256 append-only ledger verified via `/ledger/verify` | `ibvap-backend/app/ledger.py`, `ibvap-backend/app/security.py` |
| **Multi-Site RBAC & Auth** | `operator`, `supervisor`, `admin` roles, `site_memberships`, PBKDF2-SHA256 passwords, HS256 JWT & brute-force lockout | `ibvap-backend/app/security.py`, `ibvap-backend/app/main.py` |
| **Tactical Console & Landing** | Cinematic landing page (`/`) paired with React/Tailwind/DaisyUI Command Console (`/dashboard` & 16 operational views) | `frontend/src/landing/`, `frontend/src/App.tsx` |
| **Agent37 / LLM Analyst** | AES-encrypted API keys supporting Agent37 Cloud, Google Gemini, OpenAI-compatible APIs & demo mode | `ibvap-backend/app/main.py`, `frontend/src/services/agent37.ts` |
| **Terrain, Recommendations & C2** | GIS elevation/slope enrichment, advisory QRT actions, legal holds, signed JSON backups & HMAC-signed C2 webhooks | `ibvap-backend/app/terrain_service.py`, `recommendation_service.py`, `backup_service.py` |

---

## 2. System Architecture

### 2.1 High-Level Component Architecture

BorderGuard AI separates public presentation, operator command UI, real-time video inference, cryptographic auditing, and persistence into clearly bounded tiers:

```mermaid
flowchart TB
  subgraph Client["Browser Client (React 18 + Vite + TypeScript)"]
    Landing["Landing Experience (/)"]
    Console["Command Console (/dashboard, /alerts, ...)"]
    TFJS["Edge Browser AI (TF.js WebGL + COCO-SSD)"]
    WSClient["WebSocket & MJPEG Client (Short-Lived Grants)"]
  end

  subgraph Gateway["FastAPI Core Service (ibvap-backend/app/main.py)"]
    Auth["JWT Auth + Site-Scoped RBAC"]
    API["REST API Endpoints (Swagger /docs)"]
    WSMgr["WebSocket Manager (/ws/alerts)"]
    Media["MJPEG Stream & Single-Frame Routes"]
    AIAnalyst["Agent37 / Gemini / OpenAI Analyst"]
  end

  subgraph Pipeline["Real-Time Video & Analytics Engine"]
    Ingest["VideoCaptureWorker + BoundedFrameQueue (Drop-Oldest)"]
    Tamper["OpenCV Tamper & Health Screening"]
    YOLO["YOLODetector (ONNX Runtime / OpenCV DNN)"]
    Track["ObjectTracker (IoU + Centroids + Dwell)"]
    Rules["RuleEngine (Tripwire, Polygon, Loiter, Dedup)"]
    Weapon["TemporalWeaponVerifier + SecondaryClassifier"]
  end

  subgraph SecurityPersistence["Cryptographic & Persistence Layer"]
    AES["AES-256-GCM Field & Evidence Encryption"]
    Ledger["SHA-256 Append-Only Ledger (ledger.py)"]
    DB[("SQLite WAL (Default) / PostgreSQL (Supabase Pooler)")]
    Backup["HMAC-SHA256 Signed Site Backups"]
  end

  Landing -->|"Launch / Sign In"| Console
  Console -->|"BorderGuard AI Header Link"| Landing
  Console <-->|"REST + Bearer JWT"| API
  TFJS -->|"Local Webcam & File Detections"| Console
  WSClient <-->|"Grant Token"| WSMgr
  WSClient <-->|"Grant Token"| Media

  API --> Auth
  Auth --> DB
  API --> AIAnalyst
  Media --> Ingest
  Ingest --> Tamper --> YOLO --> Track --> Rules --> Weapon
  Rules --> AES --> DB
  Rules --> Ledger --> DB
  Rules --> WSMgr
  API --> Backup
```

### 2.2 Video Ingestion & Analytics Pipeline

For every connected RTSP stream, video fixture, or uploaded frame, processing follows a bounded, non-blocking sequence designed to keep operator latency predictable:

```mermaid
sequenceDiagram
  participant Src as "Camera / RTSP / Fixture"
  participant Q as "BoundedFrameQueue (maxsize=30)"
  participant CV as "Tamper & Health Check"
  participant NN as "YOLODetector (640x640 ONNX)"
  participant TR as "ObjectTracker"
  participant RE as "RuleEngine & WeaponVerifier"
  participant DB as "SQLAlchemy + AES-GCM + Ledger"
  participant UI as "Console UI & C2 Webhook"

  Src->>Q: Capture raw BGR frame
  Note over Q: If depth >= 30, pop oldest stale frame
  Q->>CV: Pop frame for analysis
  CV->>CV: Luminance, Laplacian blur, freeze check
  opt Tamper detected
    CV->>DB: Create encrypted tamper alert + ledger entry
    DB-->>UI: Broadcast over /ws/alerts
  end
  CV->>NN: Inference every IBVAP_INFERENCE_STRIDE frames (default 2)
  NN->>TR: Normalized XYWH boxes [0..100%]
  TR->>RE: Active tracks (track_id, direction, dwell, missed_frames)
  RE->>RE: Check FenceRules, spatial-temporal fingerprint & weapon window
  opt Verified event
    RE->>DB: AES-256-GCM encrypt detail/snapshot + append SHA-256 ledger
    DB-->>UI: WebSocket push + signed C2 HTTP webhook
  end
```

### 2.3 Hybrid Server + Browser AI Inference

BorderGuard AI operates two complementary detection paths so operators maintain visibility across both server-hosted RTSP cameras and client-attached sensors:

1. **Server-Side ONNX Pipeline (`ibvap-backend/app/yolo_detector.py`):**
   - Loads `yolo_weights.onnx` via `onnxruntime` (`CPUExecutionProvider` with configurable `IBVAP_ORT_THREADS`, fallback to `cv2.dnn.readNetFromONNX`).
   - Supports both **YOLOv5** (`[25200, 85]`) and **YOLOv8** (`[84, 8400]` / `[8400, 84]`) output tensors across all 80 COCO classes.
   - Applies Non-Maximum Suppression (`nms_thresh=0.45`), lowers candidate threshold selectively for weapon-like COCO classes (`knife`, `scissors`, `baseball bat`, `fork`, `spoon`) so temporal verification can evaluate candidates, and filters oversized background hallucinations (`area > 80%` with confidence `< 0.65`).
   - *Safety guard:* `classify_person_attire()` strictly outputs `person_type: "unknown"` and `is_friendly: false` — clothing color/texture is **never** used to auto-suppress or profile detections.
2. **Client-Side Edge Pipeline (`frontend/src/services/aiDetection.ts`):**
   - Uses `@tensorflow/tfjs` (`webgl` backend with automatic fallback) and `@tensorflow-models/coco-ssd` (`mobilenet_v2` base) inside the browser.
   - Runs real-time inference on local webcams (`getUserMedia`) and uploaded MP4/WebM/MOV files in `LiveMonitor` and `CameraGrid`, falling back cleanly to backend single-frame `POST /cameras/{cam_id}/process-frame` when needed.

---

## 3. Technology Stack

All versions listed below match `frontend/package.json`, `ibvap-backend/requirements.lock`, `.nvmrc`, `.python-version`, and `Dockerfile`.

| Layer | Technology | Version / Specification |
|---|---|---|
| **Frontend Framework** | React + TypeScript | React `^18.3.1`, TypeScript `^5.6.3`, Vite `^5.4.10` |
| **UI & Styling** | Tailwind CSS + DaisyUI + Tabler Icons | Tailwind `^3.4.14`, DaisyUI `^4.12.14` |
| **Motion & Landing Graphics** | Motion (`motion/react`) + GSAP | Motion `^14.14.0`, GSAP `^3.15.1` |
| **Browser Edge AI** | TensorFlow.js + COCO-SSD | `@tensorflow/tfjs` `^4.22.0`, `@tensorflow-models/coco-ssd` `^2.2.3` |
| **Backend Web Framework** | FastAPI + Uvicorn + Pydantic v2 | Python `3.12.8`, FastAPI `0.141.1`, Uvicorn `0.52.4`, Pydantic `2.13.5` |
| **Computer Vision & ML** | OpenCV Headless + ONNX Runtime + NumPy | `opencv-python-headless` `5.0.0.93`, `onnxruntime` `1.31.0`, `numpy` `2.5.4` |
| **Database & ORM** | SQLAlchemy + SQLite / PostgreSQL (Supabase) | SQLAlchemy `2.0.52`, `psycopg2-binary` `2.9.13` |
| **Cryptography & Auth** | `cryptography` (AES-256-GCM) + `python-jose` + `passlib` | `cryptography` `46.0.6`, `python-jose` `3.5.0`, `passlib` `1.7.4` (`pbkdf2_sha256`) |
| **Runtime & CI** | Node.js + Python + Docker + GitHub Actions | Node `22.20.0`, Python `3.12.8`, `ubuntu-24.04` CI |

---

## 4. Repository Structure

```text
borderGuard-AI/
├── .dockerignore                      # Excludes local DBs, secrets, .venv & node_modules from builds
├── .env.example                       # Reference environment configuration
├── .github/workflows/ci.yml           # CI pipeline: compileall, backend & frontend tests, build
├── .nvmrc / .python-version           # Pinned toolchains (Node 22.20.0 / Python 3.12.8)
├── Dockerfile                         # Multi-stage Node 22 build + Python 3.12 runtime image
├── render.yaml                        # Render Docker deployment blueprint
├── Makefile                           # Unified install, test, typecheck, build, docker-build, run
├── run.sh                             # Unified local runner (ports 8000 & 3000 + health checks)
├── README.md                          # Master documentation (this file)
├── *.md                               # Companion specs (architecture, api, database, prd, security, etc.)
│
├── frontend/                          # BorderGuard AI Landing Page & Command Console
│   ├── index.html                     # Entry HTML with pre-paint light/dark theme script
│   ├── package.json
│   ├── vercel.json                    # Vercel SPA routing rewrites
│   ├── public/_redirects              # Netlify / Cloudflare Pages SPA routing fallback
│   ├── public/landing/                # Brandmark, frontier WebPs, workspace previews, 180/90 optical frames
│   └── src/
│       ├── main.tsx                   # Entry router: `/` -> LandingPage, `/dashboard` etc. -> ConsoleEntry
│       ├── ConsoleEntry.tsx           # ErrorBoundary + AppProvider + App shell
│       ├── App.tsx                    # Core page router (17 views) + global modals & banners
│       ├── context/AppContext.tsx     # Authoritative API sync, polling, WebSocket, webcam & alert state
│       ├── types/index.ts             # TypeScript domain models
│       ├── utils/camera.ts            # Webcam capability & telemetry freshness helpers
│       ├── landing/                   # LandingPage, Cinema, Workflow, Platform, Editorial, navigation
│       ├── services/
│       │   ├── api.ts                 # Typed REST + grant + multipart upload client
│       │   ├── aiDetection.ts         # TensorFlow.js WebGL COCO-SSD loader
│       │   ├── agent37.ts             # Agent37 / Gemini AI investigation & briefing client
│       │   ├── evidenceCapture.ts     # Snapshot + bounding-box canvas capture
│       │   ├── mockScenes.ts          # Offline fallback SVG camera renderers
│       │   └── soundService.ts        # Web Audio API audible alert synthesis
│       ├── components/
│       │   ├── Sidebar.tsx            # Collapsible glass nav; BorderGuard AI logo links to `/`
│       │   ├── Topbar.tsx             # Breadcrumbs, live IST clock, Armed toggle, auth drawer, [K] demo
│       │   ├── Dashboard/             # DashboardHome operational overview
│       │   ├── LiveMonitor/           # LiveMonitor, CamViewport (single-frame/step inspect), AlertsPanel
│       │   ├── CameraGrid/            # Multi-camera hardware/RTSP/file grid + Add Feed modal
│       │   ├── AlertsLog/             # AlertsLog + minimal single-line enterprise AlertFeedView & Vault
│       │   ├── Analytics/             # Event timeline & trend visualizations
│       │   ├── AiPipeline/            # Model provenance, audit log & ledger verification view
│       │   ├── Watchlist/             # WatchlistPage (site-scoped encrypted face reference manager)
│       │   ├── FeatureControls/       # FeatureControlsPage (admin site feature switches)
│       │   ├── CameraConfig/          # Camera & virtual fence rule configuration
│       │   ├── AIInvestigation/       # Agent37 incident timeline & threat analysis view
│       │   ├── AIBriefing/            # Agent37 executive period surveillance briefing
│       │   ├── DashboardSettings/     # Admin Agent37 / Gemini / OpenAI API key configuration
│       │   ├── Modals/                # EvidenceModal, FullscreenModal, PatrolModal, Confirm/Reason modals
│       │   └── Spatial/               # SpatialBackground & MotionPrimitives
│       └── __tests__/                 # 6 Node test suites (24 tests total)
│
└── ibvap-backend/                     # FastAPI Core Video Analytics & Security Microservice
    ├── .env.example
    ├── requirements.txt / requirements.lock
    ├── yolo_weights.onnx              # Local ONNX object detection model weights
    ├── fixtures/test_crossing.mp4     # Loopable fixture stream for CAM-02 / offline testing
    ├── verify_mvp.py / reset_demo_db.py
    ├── test_*.py                      # Backend unit & E2E verification suites
    └── app/
        ├── main.py                    # FastAPI app, REST endpoints, Agent37 & WebSocket bus
        ├── database.py                # SQLAlchemy engine, SQLite WAL & Supabase pooler normalizer
        ├── models.py                  # Full ORM schema (34 SQLAlchemy models)
        ├── schemas.py                 # Pydantic schemas with camelCase serialization
        ├── security.py                # AES-256-GCM, JWT, PBKDF2, RBAC, lockout & browser grants
        ├── video_stream.py            # BoundedFrameQueue, VideoCaptureWorker & tamper engine
        ├── yolo_detector.py           # YOLODetector (ONNX Runtime / OpenCV DNN + NMS)
        ├── tracker.py                 # ObjectTracker (IoU association, direction, dwell, lost TTL)
        ├── rule_engine.py             # Tripwire/polygon geometry, event dedup, weapon & C2 dispatch
        ├── weapon_verifier.py         # TemporalWeaponVerifier (rolling evidence window & latching)
        ├── secondary_classifier.py    # SecondaryWeaponClassifierInterface + optional ONNX classifier
        ├── ledger.py                  # Append-only SHA-256 hash chain & tamper verification
        ├── terrain_service.py         # SRTM-v3 / CartoDEM-v1 elevation/slope/landcover enrichment
        ├── recommendation_service.py  # Correlated-alert tactical QRT recommendation engine
        ├── model_registry.py          # ONNX deployment tracking, staging, promotion & rollback
        ├── governance.py              # Biometric/ANPR legal approval & redaction manager
        ├── backup_service.py          # Site backup export, HMAC signing & preflight restore validation
        ├── evaluation.py              # Ground-truth annotation catalog & IoU precision/recall metrics
        ├── feature_flags.py           # Persistent site-scoped module toggles
        ├── analytics_config.py        # Tunable thresholds from environment variables
        ├── fixture_generator.py       # Synthetic frame/fixture generation helpers
        ├── seed.py                    # Multi-site, camera, rule & gated dev user seeding
        └── ws_manager.py              # Async WebSocket connection pool & broadcast manager
```

---

## 5. Core Modules & Workflows

### 5.1 Virtual Fence Tripwires & Behavioral Rules

Defined in `ibvap-backend/app/rule_engine.py` and `ibvap-backend/app/models.py` (`FenceRule`):

- **Coordinate Space:** Virtual fence boundaries use normalized 2D image-plane percentage coordinates (`[0.0..100.0] × [0.0..100.0]`), ensuring consistent evaluation regardless of camera resolution.
- **Rule Types:**
  - `tripwire`: 2-point directional line segments evaluated via segment intersection (`line_intersect`) between consecutive centroid positions (`direction`: `bidirectional`, `left_to_right`, `right_to_left`, `entry`, `exit`).
  - `polygon_zone`: Multi-vertex exclusion zones evaluated via ray-casting `point_in_polygon`.
  - `loiter_zone`: Monitors track dwell duration inside restricted sectors.
- **Class Gating & Cooldowns:** Rules filter target COCO classes (e.g., `["person", "car", "truck", "motorcycle"]`) and enforce bounded per-track cooldowns (`IBVAP_ALERT_COOLDOWN_SECONDS`, default `30s`).

### 5.2 Multi-Object Tracking & Deduplication

- **Tracking (`ibvap-backend/app/tracker.py`):** Matches incoming XYWH `[0..100%]` boxes against active camera tracks using IoU overlap (`TRACKER_IOU_THRESHOLD = 0.25`) and centroid tracking. Tracks preserve `history`, `velocity`, `direction`, `first_seen`, `hit_streak`, and survive temporary occlusions up to `TRACKER_MAX_MISSED_FRAMES = 10` before transitioning to a bounded lost-track cache (`TTL = 15s`, `max_size = 256`).
- **Event Deduplication (`rule_engine.py`):** Independent of transient track IDs, candidate alerts compute a semantic `event_fingerprint` quantized by `(cam_id, rule_id, class_name, spatial_bucket, time_bucket)` (`10%` spatial buckets, `5s` time buckets) cached in a bounded `OrderedDict` (`max_entries = 10000`), preventing duplicate alert storms when a detector flickers or re-acquires an intruder.

### 5.3 Temporal Weapon Verification & Secondary Classification

To suppress fleeting false positives (e.g., cell phones or remotes misread on a single frame as knives):

1. Weapon-candidate detections (`knife`, `scissors`, `baseball bat`, etc.) require confidence `>= IBVAP_WEAPON_POTENTIAL_THRESHOLD` (`0.35`) to enter tracking as `potential`.
2. `TemporalWeaponVerifier` (`weapon_verifier.py`) maintains a rolling evidence window (`IBVAP_WEAPON_VERIFICATION_WINDOW_SECONDS = 2.0s`).
3. Escalation to `verified_ai` requires at least `IBVAP_WEAPON_MIN_DETECTIONS` (`3`) detections meeting `IBVAP_WEAPON_MIN_CONFIDENCE` (`0.60`), after which per-track latching enforces `IBVAP_WEAPON_ALERT_COOLDOWN_SECONDS` (`60s`).
4. `SecondaryWeaponClassifierInterface` (`secondary_classifier.py`) provides an optional `224×224` ONNX crop classifier hook (`knife`, `firearm`, `other_object`, `uncertain`); when unconfigured, it safely reports `uncertain` without blocking the primary pipeline or fabricating weapon classifications.

### 5.4 Camera Health & Anti-Tamper Diagnostics

`check_camera_health_and_tampering()` (`ibvap-backend/app/video_stream.py`) executes `< 1.5 ms` algorithmic OpenCV checks before neural inference:

- **Signal Loss (`signal_loss`):** Detects empty or zero-byte frames.
- **Lens Obstruction / Spray Paint / Glare (`lens_obstruction`):** Daytime frames with `mean_lum < 10.0`, `mean_lum > 248.0`, or `lum_var < 15.0`.
- **IR Illuminator Failure (`ir_illuminator_failure`):** Night-mode frames with `mean_lum < 2.0` or `lum_var < 3.0`.
- **Camera Defocus / Blurred Lens (`camera_defocus`):** Edge density collapse measured by `Var(Laplacian(gray)) < 14.0` while luminance variance remains `> 40.0`.
- **Stream Freeze (`stream_freeze`):** Exact frame duplication where `max(cv2.absdiff(frame, last_frame)) == 0`.

### 5.5 Agent37 / LLM Incident Investigation & Briefings

Admins can configure an AI provider key in **Dashboard Config** (`PUT /api/settings/agent37`), encrypted at rest in `site_settings`:

- **Supported Providers (Auto-Detected):** Agent37 Cloud (`sk_live_...`), Google Gemini (`AIza...`, auto-discovers available models via `v1`/`v1beta`), OpenAI / OpenAI-compatible endpoints (`sk-...`), or offline demo keys (`mock_*`, `test_*`, `agent37-demo-key`).
- **Incident Investigation (`POST /api/ai/investigate`):** Supervisor+ workflow that decrypts the primary alert plus correlated alerts from the same camera within a `±30 min` window and returns a structured threat level, timeline, key findings, recommended actions, and confidence score.
- **Surveillance Briefing (`POST /api/ai/briefing`):** Aggregates 1h–168h alert metrics, severity breakdowns, and hotspot cameras into an executive operational briefing.

### 5.6 Terrain Enrichment & Tactical Recommendations

- **Terrain Enrichment (`terrain_service.py`):** Parses camera GPS metadata (`camera.geo`) or derives deterministic sector coordinates to compute elevation (`m`), slope (`deg`), land cover (`rocky_ridge`, `dense_foliage`, `waterway`, `paved_road`, `arid_scrub`), nearest road distance, and water proximity (`SRTM-v3 / CartoDEM-v1`).
- **Recommendations (`recommendation_service.py`):** Correlates same-site alerts within 30 minutes and produces cited, uncertainty-scored advisory tactical SOP steps requiring explicit human supervisor review (`POST /api/recommendations/{id}/review`).

### 5.7 Watchlist References & Site Feature Controls

- **Watchlist References (`WatchlistPage.tsx`, `main.py`):** Authenticated site-scoped endpoint accepting bounded uploads (`5 MB`, `4096 px` max, JPEG/PNG/WebP), validating at least one detected face using multi-stage OpenCV orientation/cascade/YOLO/skin checks, encrypting raw image bytes via AES-256-GCM, and storing SHA-256 fingerprints. Explicitly flagged `reference_only` until a dedicated biometric embedding provider is integrated.
- **Feature Controls (`FeatureControlsPage.tsx`, `feature_flags.py`):** Persistent per-site admin toggles for four operational modules (`alert_ingestion`, `watchlist_references`, `anpr_processing`, `tactical_recommendations`) audited in `audit_log`.

---

## 6. Security, Cryptography & Multi-Site Tenancy

BorderGuard AI enforces layered zero-trust protections in `ibvap-backend/app/security.py`, `ledger.py`, and `governance.py`:

| Control | Implementation Details |
|---|---|
| **At-Rest Field Encryption** | **AES-256-GCM** with version prefixes (`v1:...`) encrypting `alerts.detail_enc`, `alerts.snapshot_enc`, `evidence_assets.encrypted_data`, `camera_credentials`, `watchlist_entries.reference_bytes_enc`, and Agent37 keys. Loaded from `IBVAP_AES_KEY_B64` or auto-generated local `.aes_key` in dev. Supports `rotate_key()`. |
| **Tamper-Evident Ledger** | Append-only **SHA-256 hash chain** (`ledger_records`) hashing canonical encrypted alert payloads + `prev_hash` (`0 * 64` genesis). `GET /ledger/verify` walks every sequence record to catch out-of-band DB mutations. |
| **Password & JWT Security** | **PBKDF2-SHA256** (`passlib`) password hashing; **HS256 JWT** tokens (8h expiry default); automatic account lockout (`10 min`) after `5` failed login attempts. |
| **Multi-Site RBAC** | Three-tier hierarchy (`operator` < `supervisor` < `admin`). Claims carry `site_ids` resolved dynamically from `site_memberships` (`admin` receives `["*"]`), checked on endpoints via `validate_site_access()`. |
| **Short-Lived Browser Grants** | Browser `<img src>` MJPEG streams and `WebSocket` connections never pass long-lived Bearer tokens in URLs; instead, authenticated API calls mint purpose-bound grants (`POST /cameras/{cam_id}/media-grant`, `POST /api/alerts/websocket-grant`, TTL `30–900s`, default `300s`). |
| **Fail-Closed Production Startup** | When `IBVAP_ENV=production`, `validate_production_config()` aborts startup if `IBVAP_JWT_SECRET`, `IBVAP_AES_KEY_B64`, `IBVAP_C2_SECRET`, or `IBVAP_CORS_ORIGINS` use defaults or wildcards. |
| **C2 Webhook Integrity** | Signs outbound tactical webhooks with **HMAC-SHA256** (`C2_SECRET_KEY`), timestamps, and idempotency keys (`verify_c2_replay` rejects `> 300s` clock drift). |
| **Signed Backups & Legal Holds** | `backup_service.py` creates JSON archives with `HMAC-SHA256` manifest signatures and `SHA-256` payload checksums; `legal_holds` protect alerts/evidence from retention cleanup. |
| **Governance & Redaction** | `governance.py` tracks legal approvals for `face_recognition` and `anpr`, and provides `redact_sensitive_image()` overlays when operating in restricted mode. |

> **Honest Security & Architecture Boundaries:**
> - **Rate Limiting:** Not implemented inside FastAPI; deploy behind a reverse proxy / API gateway (Nginx, Envoy, Cloudflare) with rate limits on `/auth/login`, `/auth/register`, watchlist uploads, and integrity routes.
> - **External Blockchain Anchoring:** ORM tables (`ledger_anchors`, `merkle_anchors`, `anchor_signatures`) and config placeholders (`IBVAP_BLOCKCHAIN_*`) exist in `models.py` / `.env.example`, while active runtime verification is handled by the local SHA-256 hash chain in `ledger.py`.
> - **Migrations:** Tables are initialized via `Base.metadata.create_all()` plus `ensure_schema_compatibility()` additive column checks in `database.py`; adopt Alembic migrations before large-scale schema evolution.
> - **Process-Local State:** `BoundedFrameQueue`, tracker history, deduplication caches, and `WebSocketManager` run in-process for single-hub deployment. Multi-replica scaling requires external Redis/broker transport and S3/object storage.

---

## 7. Database Schema & Persistence

Defined across **34 SQLAlchemy models** in `ibvap-backend/app/models.py`:

```mermaid
erDiagram
  SITES ||--o{ SITE_MEMBERSHIPS : grants
  USERS ||--o{ SITE_MEMBERSHIPS : holds
  SITES ||--o{ CAMERAS : owns
  SITES ||--o{ WATCHLIST_ENTRIES : scopes
  SITES ||--o{ FEATURE_FLAGS : configures
  CAMERAS ||--o| CAMERA_CREDENTIALS : stores
  CAMERAS ||--o{ FENCE_RULES : enforces
  CAMERAS ||--o{ ALERTS : generates
  ALERTS ||--o{ EVIDENCE_ASSETS : attaches
  ALERTS ||--o{ ALERT_DISPOSITIONS : records
  ALERTS ||--o{ ALERT_ESCALATIONS : tracks
  ALERTS ||--|| LEDGER_RECORDS : chains
  ALERTS ||--o| TERRAIN_ENRICHMENTS : enriches
  ALERTS ||--o| RECOMMENDATIONS : advises
  ALERTS ||--o{ LEGAL_HOLDS : protects
  MERKLE_ANCHORS ||--o{ ANCHOR_SIGNATURES : collects
```

### Model Inventory by Domain

| Domain | Models (`ibvap-backend/app/models.py`) |
|---|---|
| **Tenancy & Access** | `Site`, `SiteMembership`, `User`, `FeatureFlag`, `SiteSettings`, `GovernanceApproval` |
| **Sensors & Rules** | `Camera`, `CameraCredentialReference`, `FenceRule`, `RuleSetVersion` |
| **Alerts & Forensics** | `Alert`, `AlertDisposition`, `AlertEscalation`, `EvidenceAsset`, `EvidenceRetentionPolicy`, `LegalHold`, `WatchlistEntry` |
| **Integrity & Ledger** | `LedgerRecord`, `AuditLog`, `SystemEvent`, `BackupRestoreJob`, `LedgerAnchor`, `MerkleAnchor`, `AnchorSignature` |
| **Intelligence & GIS** | `TerrainEnrichment`, `Recommendation`, `ModelDeployment`, `ModelPromotion`, `ModelProvenance` |
| **Evaluation & C2** | `EvaluationDataset`, `EvaluationReport`, `EvaluationAnnotation`, `C2Integration`, `C2DeliveryAttempt` |

### Core Storage Engines (`ibvap-backend/app/database.py`)

- **Local Development Default:** SQLite (`sqlite:///./ibvap.db`) configured automatically with `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, and `PRAGMA synchronous=NORMAL`.
- **PostgreSQL & Supabase Support:** `_normalize_database_url()` automatically normalizes `postgres://` to `postgresql://`, URL-encodes `@` characters in database passwords, appends `sslmode=require` for Supabase hosts, rewrites `.pooler.supabase.com:5432` to transaction pooler port **`6543`**, and activates SQLAlchemy `NullPool` to avoid Supabase session pool saturation (`EMAXCONNSESSION`).

---

## 8. Frontend Command Console & Landing Experience

### Entry & Navigation Architecture (`frontend/src/main.tsx`)

- **Public Landing Experience (`/`):** Opens on first visit (`LandingPage.tsx`), featuring multi-chapter optical surveillance storytelling (`Cinema.tsx` scrubbing 180 desktop / 90 mobile WebP hardware frames), interactive workflow overview, capability accordion, comparison table, and direct **Login** (`/dashboard#sign-in`) & **Launch Dashboard** (`/dashboard`) links.
- **Bidirectional Brand Return:** Clicking the **BorderGuard AI** logo/title in the desktop `Sidebar.tsx` or mobile `Topbar.tsx` routes directly back to `/` (Landing Page).
- **Spatial Glass Console (`/dashboard` and internal navigation):**
  - `Live monitor` — Single-camera primary HUD viewport with live webcam/RTSP/file playback, virtual tripwire overlay, `[K]` threat simulation shortcut, instant snapshot freeze, and synchronous backend YOLO single-frame analysis (`CamViewport.tsx` + `AlertsPanel.tsx`).
  - `Camera feeds` — Multi-feed 2×2+ grid supporting webcam device selection, RTSP stream registration, drag-and-drop video file analysis, snapshot capture, fullscreen inspection, and camera removal (`CameraGrid.tsx`).
  - `Alert feed` — Minimal, borderless single-line enterprise toolbar (`All alerts` category selector → `Search alerts` → `Filter` popover [type, severity, camera, state, provenance] → `Group by` [None / Camera / Threat] → `...` utility menu [ledger verification & provenance info] → muted event count) above a sortable data table with bulk disposition controls (`AlertFeedView.tsx`).
  - `Overview`, `Evidence vault`, `Event timeline`, `Audit & access`, `Watchlist references`, `Feature controls`, `Settings`, `Dashboard config`, `Incident investigation`, `Surveillance briefing`, plus `Privacy`, `Terms`, and `Contact`.

---

## 9. API Reference Summary

Full interactive schemas are served live by FastAPI at `http://localhost:8000/docs` (Swagger) and `http://localhost:8000/redoc`. All JSON responses use **camelCase** keys for frontend consumption via Pydantic schemas in `ibvap-backend/app/schemas.py`.

| Category | Key Endpoints | Auth Scope |
|---|---|---|
| **System & Telemetry** | `GET /`, `GET /health`, `GET /ready`, `GET /metrics` | Open / Operator+ (`/metrics`) |
| **Authentication** | `POST /auth/login`, `POST /auth/register`, `GET /auth/me` | Open / Bearer JWT |
| **Sites & Access** | `GET/POST /api/sites`, `GET/POST/PATCH/DELETE /api/sites/{site_id}/memberships...`, `GET/PATCH /api/sites/{site_id}/feature-flags...`, `POST /api/sites/{site_id}/cameras/onboard-test` | Operator+ / Supervisor / Admin |
| **Watchlist** | `POST/GET/PATCH/DELETE /api/sites/{site_id}/watchlist...`, `GET .../photo` | Operator+ |
| **Cameras & Media** | `GET/POST/DELETE /cameras` (`/api/cameras`), `POST /cameras/{id}/media-grant`, `GET .../stream`, `GET .../frame`, `GET .../detections`, `POST .../step-frame`, `POST .../process-frame`, `PATCH .../toggle`, `PATCH .../night` | Operator+ / Grant / Admin (`toggle`, `POST`, `DELETE`) |
| **Fence Rules** | `GET/POST /fence-rules`, `DELETE /fence-rules/{rule_id}` | Operator+ / Admin |
| **Alerts & Triage** | `GET/POST /alerts`, `PATCH /alerts/{id}`, `POST /api/alerts/{id}/disposition`, `POST /api/alerts/{id}/escalate`, `GET /api/alerts/escalations`, `POST /api/alerts/bulk-disposition`, `POST /api/alerts/siren/silence`, `GET /api/alerts/reports/quality-feedback` | Operator+ |
| **Evidence & Forensics** | `GET /alerts/{id}/evidence`, `GET /alerts/export.csv`, `POST/DELETE /api/alerts/{id}/legal-hold`, `GET /ledger/verify`, `POST /ledger/tamper-demo/{alert_id}`, `GET /audit-log` | Operator+ / Supervisor+ |
| **Terrain & Advice** | `GET /api/alerts/{id}/terrain`, `POST /api/alerts/{id}/enrich`, `GET /api/alerts/{id}/recommendation`, `POST /api/recommendations/{id}/review` | Operator+ / Supervisor+ |
| **Backups & C2** | `POST /api/system/backup`, `POST .../validate`, `POST .../restore`, `POST .../retention/cleanup`, `GET /api/c2/deliveries`, `POST .../retry`, `POST /api/c2/mock-webhook` | Admin / Supervisor+ |
| **Agent37 AI** | `GET/PUT/DELETE /api/settings/agent37`, `POST /api/ai/investigate`, `POST /api/ai/briefing` | Operator+ (`GET`) / Admin (`PUT`, `DELETE`) / Supervisor+ (`POST`) |
| **WebSockets** | `POST /api/alerts/websocket-grant`, `WS /ws/alerts` | Operator+ / Grant |

---

## 10. Configuration & Environment Variables

Copy `.env.example` to `.env` (at project root and/or `ibvap-backend/.env`). Never commit `.env` or real secrets.

| Variable | Default | Description |
|---|---|---|
| `IBVAP_ENV` | `development` | Set to `production` to enforce strict secret/CORS startup validation |
| `IBVAP_SERVE_FRONTEND` | `false` (`true` in Docker) | Serve built `frontend/dist` assets and SPA routes directly from FastAPI |
| `HOST` / `PORT` | `127.0.0.1` / `8000` | Backend bind address and port (respects platform `$PORT` in Docker) |
| `DATABASE_URL` | `sqlite:///./ibvap.db` | SQLite path or `postgresql://...` (supports Supabase pooler `:6543`) |
| `IBVAP_JWT_SECRET` | *(dev fallback)* | HS256 JWT signing secret (`>= 32` chars required in production) |
| `IBVAP_AES_KEY_B64` | *(auto `.aes_key` in dev)* | Base64-encoded 256-bit AES key (required in production) |
| `IBVAP_CORS_ORIGINS` | `http://localhost:3000` | Explicit comma-separated origins (wildcard forbidden in production) |
| `IBVAP_ALLOW_GUEST_OPERATOR` | `false` | Local-only anonymous fallback; disabled in production |
| `IBVAP_STRICT_WS_AUTH` | `true` | Require JWT or browser grant on `/ws/alerts` |
| `IBVAP_MEDIA_GRANT_TTL_SECONDS` | `300` | Lifetime (`30–900s`) for stream and WebSocket browser grants |
| `IBVAP_SEED_DEMO_USERS` | `false` (`true` via `run.sh`) | Seed local dev users (`admin`, `supervisor`, `operator`) |
| `IBVAP_SEED_DEMO_ALERTS` | `false` | Seed initial `simulation`-tagged alerts on empty database |
| `IBVAP_ENABLE_SIMULATION` | `false` | Enable background periodic synthetic telemetry worker |
| `IBVAP_DEMO_*_PASSWORD` | `admin123` / `supervisor123` / `operator123` | Passwords applied when seeding local dev accounts |
| `AI_CONFIDENCE_THRESHOLD` | `0.50` | Primary neural detector confidence threshold |
| `IBVAP_INFERENCE_STRIDE` | `2` | Run YOLO inference every *N* captured frames |
| `IBVAP_ORT_THREADS` | `2` | Bounded ONNX Runtime intra-op CPU threads |
| `IBVAP_ALERT_COOLDOWN_SECONDS` | `30` | Track cooldown + semantic deduplication TTL |
| `IBVAP_WEAPON_VERIFICATION_WINDOW_SECONDS` | `2.0` | Rolling temporal buffer for weapon confirmation |
| `IBVAP_WEAPON_MIN_DETECTIONS` | `3` | Detections >= `IBVAP_WEAPON_MIN_CONFIDENCE` (`0.60`) needed for `verified_ai` |
| `IBVAP_WEAPON_POTENTIAL_THRESHOLD` | `0.35` | Minimum score to retain candidate weapon detections |
| `IBVAP_SECONDARY_CLASSIFIER_ENABLED` | `false` | Enable optional ONNX secondary weapon crop classifier |
| `IBVAP_WATCHLIST_MAX_REFERENCE_BYTES` | `5242880` | Max watchlist photo upload size (`5 MB`) |
| `IBVAP_WATCHLIST_MAX_IMAGE_DIMENSION` | `4096` | Max width/height (`px`) for watchlist images |
| `IBVAP_C2_SECRET` / `IBVAP_C2_URL` | local webhook | HMAC-SHA256 signing key and target URL for C2 dispatch |
| `IBVAP_BACKUP_SECRET` | *(dev fallback)* | HMAC-SHA256 manifest signing key for site backup exports |
| `AGENT37_API_KEY` / `AGENT37_BASE_URL` / `AGENT37_MODEL` | *(optional)* | Environment fallback if not configured via Admin Settings UI |
| `VITE_API_BASE` | `http://<hostname>:8000` | Backend origin (or `/` for same-origin Docker/proxy; WebSockets derive `ws:`/`wss:` automatically) |

---

## 11. Installation & Quick Start

### Prerequisites

- **Python** `3.12.8` (`.python-version`)
- **Node.js** `22.20.0` (`.nvmrc`) and **npm** `10+`
- **Optional:** PostgreSQL / Supabase project, or Docker

### 11.1 Linux / macOS

Using the included `Makefile` and unified `./run.sh`:

```bash
# 1. Configure environment
cp .env.example .env

# 2. Install backend (.venv + requirements.lock) and frontend dependencies
make install

# 3. Verify tests and build
make test
make build

# 4. Launch Backend (:8000) and Frontend (:3000) together
chmod +x run.sh
./run.sh
```

### 11.2 Windows (PowerShell)

**1. Setup & Start Backend (`http://localhost:8000`):**

```powershell
cd ibvap-backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock
copy .env.example .env
# Optional for local dev user seeding:
$env:IBVAP_SEED_DEMO_USERS="true"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

**2. Setup & Start Frontend (`http://localhost:3000`) in a second terminal:**

```powershell
cd frontend
npm ci
npm run dev
```

Once running:
- **Landing Page:** `http://localhost:3000/`
- **Command Console:** `http://localhost:3000/dashboard`
- **Swagger API Docs:** `http://localhost:8000/docs`
- **Health Check:** `http://localhost:8000/health`

#### Local Development Accounts

When `IBVAP_SEED_DEMO_USERS=true` in non-production environments (`IBVAP_ENV!=production`), `seed.py` creates three local accounts (overridable via `IBVAP_DEMO_*_PASSWORD` environment variables):

| Role | Username | Email | Default Dev Password |
|---|---|---|---|
| **Admin** | `admin` | `admin@borderguard.local` | `admin123` |
| **Supervisor** | `supervisor` | `supervisor@borderguard.local` | `supervisor123` |
| **Operator** | `operator` | `operator@borderguard.local` | `operator123` |

> **Warning:** Never enable `IBVAP_SEED_DEMO_USERS` or reuse default credentials in production.

### 11.3 PostgreSQL / Supabase Setup

To connect BorderGuard AI to PostgreSQL or Supabase instead of local SQLite, set `DATABASE_URL` in `ibvap-backend/.env`:

```env
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres
```

- `ibvap-backend/app/database.py` automatically handles URL-encoding `@` characters inside passwords, upgrading `.pooler.supabase.com:5432` URLs to Transaction Pooler port `:6543`, enforcing `sslmode=require`, and enabling `NullPool` so persistent backend workers do not exhaust Supabase's session connection pool.

### 11.4 Docker & Cloud Deployment

The root `Dockerfile` performs a multi-stage build (compiling `frontend/dist` with `VITE_API_BASE=/` and packaging `ibvap-backend` with `IBVAP_SERVE_FRONTEND=true`, OpenCV system libraries, and dynamic `$PORT` binding):

```bash
docker build -t borderguard-ai:local .
docker run --rm --env-file .env -p 8000:8000 borderguard-ai:local
```

Supported cloud deployment layouts:
- **Single-Container Docker (Render / Railway / VPS):** Use [Dockerfile](Dockerfile) with the default build arguments — FastAPI serves both the API and built BorderGuard AI React SPA from one origin.
- **Split Hosting (Vercel / Netlify + Render / Railway):** The [Render blueprint](render.yaml) selects the API-only, on-demand exhibition profile. See [DEMO_CHECKLIST.md](DEMO_CHECKLIST.md) before deployment. Deploy `frontend/` to Vercel ([vercel.json](frontend/vercel.json)) or Netlify ([_redirects](frontend/public/_redirects)) with `VITE_API_BASE=https://<your-backend-host>`, and set `IBVAP_CORS_ORIGINS=https://<your-frontend-host>` on the backend.

For production deployments, mount persistent volumes for evidence/backups or connect managed PostgreSQL (Supabase), supply explicit `IBVAP_JWT_SECRET` / `IBVAP_AES_KEY_B64` / `IBVAP_C2_SECRET` / `IBVAP_BACKUP_SECRET`, and terminate TLS at a reverse proxy or platform edge.

---

## 12. Testing & Verification

GitHub Actions CI (`.github/workflows/ci.yml`) enforces compilation, backend tests, frontend tests, and the production build on every push and PR to `main`.

### Frontend Checks (`24/24` Node tests + TypeScript + Vite build)

```bash
cd frontend
npm run typecheck    # tsc --noEmit
npm test             # node --test src/__tests__/*.test.js
npm run build        # Typecheck + production Vite bundle
```

Covered frontend test suites:
- `alert_feed_ui.test.js` — Single-line toolbar controls, minimal structure & security bounds
- `dynamic_data_hardening.test.js` — Authoritative API sync, latency/GPS truthfulness & `[SIM]` provenance separation
- `landing_assets.test.js` — Desktop (180) & mobile (90) WebP frame integrity and responsive landing media
- `security_policy.test.js` — No hardcoded production credentials or URL bearer token leaks
- `watchlist.test.js` — Explicit route isolation and site-scoped multipart upload verification

### Backend Checks

```bash
# Full backend unittest discovery (from repo root)
PYTHONPATH=ibvap-backend ibvap-backend/.venv/bin/python -m unittest discover -s ibvap-backend -p 'test_*.py' -v

# Syntax compilation verification
python -m compileall -q ibvap-backend/app

# Targeted detection E2E suite (PowerShell example)
cd ibvap-backend
.\.venv\Scripts\python.exe test_object_detection_e2e.py
```

Backend suites in `ibvap-backend/` include `test_workstream_core.py`, `test_object_detection_e2e.py`, `test_tracking_and_deduplication_suite.py`, `test_watchlist_and_dedup.py`, `test_security_hardening.py`, `test_alert_system_enhancements.py`, `test_dynamic_data_contract.py`, `test_agent37_integration.py`, `test_ibvap_pipeline.py`, `test_p0_p1_suite.py`, `test_v4_release_suite.py`, `test_v5_master_suite.py`, `test_v6_field_readiness_suite.py`, and `test_full_prd_v1_e2e_suite.py`.

---

## 13. Companion Documentation & License

Additional domain specifications and operational guides are maintained in the repository root:

- [`architecture.md`](architecture.md) — Architectural decisions & scalability path
- [`api.md`](api.md) — Detailed API error codes & gateway expectations
- [`database.md`](database.md) — Schema entities, indexing & backup policies
- [`authentication-security.md`](authentication-security.md) — Hardening policy & threat checklist
- [`design.md`](design.md) — UI/UX accessibility & state design principles
- [`setup-installation.md`](setup-installation.md) — Environment troubleshooting matrix
- [`testing.md`](testing.md) & [`testing_guide.md`](testing_guide.md) — QA procedures & release verification
- [`prd.md`](prd.md) & [`docs/PRODUCT_PRD.md`](docs/PRODUCT_PRD.md) — Product requirements & changelog

### License

No license file is currently present in this repository. Before public distribution or commercial licensing, a project owner should select and add an explicit `LICENSE` file.
