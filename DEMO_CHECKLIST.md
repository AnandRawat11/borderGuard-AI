# BorderGuard AI exhibition checklist

Use a dedicated rehearsal database and authorized input. Keep a local copy ready before opening the cloud console. [Audit, measurements and open gates](docs/EXHIBITION_AUDIT.md)

## Local rehearsal on Windows

Start in a clean checkout with Python 3.12, Node 22 and npm. The following PowerShell commands copy only application code and test assets to a new folder. They avoid loading the checkout's backend `.env`, database or local key. Use a clean shell without inherited service credentials. Keep the generated folder private. Its database and encryption key belong together.

```powershell
Set-Location D:\Border-AI\borderGuard-AI
$root = (Get-Location).Path
$demo = Join-Path $env:TEMP ("borderguard-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $demo
Set-Location ibvap-backend
Copy-Item app,fixtures,models,yolo_weights.onnx,requirements.lock -Destination $demo -Recurse
Set-Location $demo
py -3.12 -m venv .venv
$python = Join-Path $demo ".venv\Scripts\python.exe"
& $python -m pip install -r requirements.lock
$env:IBVAP_ENV = "development"
$env:DATABASE_URL = "sqlite:///./rehearsal.db"
$env:IBVAP_CORS_ORIGINS = "http://127.0.0.1:3000"
$env:IBVAP_SERVE_FRONTEND = "false"
$env:LOW_MEMORY_MODE = "true"
$env:IBVAP_STREAM_ON_DEMAND = "true"
$env:IBVAP_STREAM_IDLE_SECONDS = "15"
$env:IBVAP_ORT_THREADS = "1"
$env:IBVAP_SEED_DEMO_USERS = "true"
$env:IBVAP_SEED_DEMO_ALERTS = "false"
$env:IBVAP_ENABLE_SIMULATION = "false"
$env:IBVAP_ALLOW_GUEST_OPERATOR = "false"
$env:IBVAP_ALLOW_REGISTRATION = "false"
$env:IBVAP_JWT_SECRET = & $python -c "import secrets; print(secrets.token_hex(32))"
$env:IBVAP_DEMO_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "Choose a local admin password" -AsSecureString)).Password
$env:IBVAP_DEMO_OPERATOR_PASSWORD = [guid]::NewGuid().ToString("N")
$env:IBVAP_DEMO_SUPERVISOR_PASSWORD = [guid]::NewGuid().ToString("N")
& $python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1 --no-access-log
```

In a second PowerShell window, use a clean frontend checkout without production environment files.

```powershell
Set-Location D:\Border-AI\borderGuard-AI\frontend
$env:VITE_API_BASE = "http://127.0.0.1:8000"
$env:VITE_DEMO_MODE = "false"
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1 --port 3000 --strictPort
```

Open http://127.0.0.1:3000/dashboard and sign in as `admin` with the chosen password. Reuse the same terminals and last commands after Ctrl+C. Seeding preserves existing passwords. The development backend can play the bundled **cam-2 fixture**. Its footage is prerecorded. Normal mode filters simulation events. For a separate, clearly announced demonstration of simulation alerts, use a disposable database and restart Vite with `VITE_DEMO_MODE=true`. Return it to false afterwards. Never enable this option on the production frontend.

## Split deployment

Deploy only after approval. Record both previous deploy IDs and confirm a restorable database backup. Check the actual service's instance type, memory limit, region, database and auto-deploy settings before pushing anything. A connected branch may deploy on push. Keep the current plan. The Blueprint declares `standard` and syncing it may change billing.

| Render environment | Required setting |
| --- | --- |
| `IBVAP_ENV`, `DATABASE_URL` | `production`, existing authorized PostgreSQL connection URI with TLS. Verify the destination privately. Production startup requires an explicit URL. |
| `IBVAP_AES_KEY_B64` | Preserve the original base64-encoded 32-byte key. Losing it can make existing evidence unreadable. |
| `IBVAP_JWT_SECRET`, `IBVAP_C2_SECRET`, `IBVAP_BACKUP_SECRET` | Preserve the three independent secrets. For new installations generate separate high-entropy values of at least 32 random bytes each. |
| `IBVAP_CORS_ORIGINS` | `https://borderguard-ai-omega.vercel.app`. Add only approved exact origins, comma separated. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Preserve when using Supabase Auth. Check preapproved accounts and site memberships. Local accounts use the application database. |
| `IBVAP_SERVE_FRONTEND` | `false` at Docker build and runtime for Vercel hosting. Retain `true` for an intentional combined deployment. Use lowercase values. |
| `LOW_MEMORY_MODE`, `IBVAP_STREAM_ON_DEMAND`, `IBVAP_STREAM_IDLE_SECONDS`, `IBVAP_ORT_THREADS` | `true`, `true`, `15`, `1`. On-demand processing stops after viewers leave. For unattended monitoring explicitly set on-demand to false and remeasure memory with every configured source. |
| `IBVAP_STRICT_WS_AUTH` | `true` |
| `IBVAP_ALLOW_GUEST_OPERATOR`, `IBVAP_ALLOW_REGISTRATION`, `IBVAP_SEED_DEMO_USERS`, `IBVAP_SEED_DEMO_ALERTS`, `IBVAP_ENABLE_SIMULATION`, `IBVAP_FIXTURE_MODE` | Each `false`. Verify an existing operator can sign in before the show. |

1. After review, make the verified commit available on the connected Git remote using your approved release process. Test a staging service and an isolated database first. Use the repository root as Render's Docker context, `./Dockerfile` as Dockerfile path, and `/health` as health check. Clear custom start overrides. Let Render supply `PORT`. The image launches one Uvicorn worker on all interfaces. Review environment changes before saving because they can trigger a deploy.
2. In Render, open the existing service, select **Manual Deploy → Deploy latest commit** only if its branch head matches the verified SHA. Otherwise select **Deploy a specific commit** and check auto-deploy afterwards. Verify the build uses the intended UI stage, no startup exception, one process, HTTP 200 on `/health` and `/ready`, then authenticated `/metrics`. A cold model may report unloaded until first inference. [Render deployment controls](https://render.com/docs/deploys) and [Docker builds](https://render.com/docs/docker)
3. In Vercel, open the existing project. Set Root Directory to `frontend`, framework to Vite, install command to `npm ci`, build command to `npm run build` and output directory to `dist`. Preserve `frontend/vercel.json`. Set Production `VITE_API_BASE=https://borderguard-ai-mj2k.onrender.com` after confirming the service hostname, and `VITE_DEMO_MODE=false`. Never put private keys in `VITE_*`. Use an isolated API and its exact CORS origin for previews.
4. From **Deployments**, create a deployment from the same SHA or select the matching Git deployment. Rebuild if environment variables changed. Verify the commit, then promote the verified build with the production variables to the production domain. Check direct refreshes on `/monitor` and `/alerts`, HTTPS API requests and the authenticated WSS connection. [Vercel deployment management](https://vercel.com/docs/deployments/managing-deployments)

## Before opening the exhibition

- [ ] Rehearse the exact laptop, browser, projection resolution and authorized physical camera. Close other camera applications. Use HTTPS or loopback and grant camera permission. Verify the browser camera light turns off on Stop.
- [ ] Check sign-in, refresh, authorized site, settings, event list, evidence access and sign-out. Check for failed requests, mixed content, stale badges and unexpected external traffic.
- [ ] Confirm the model files exist. Test one real inference and the intended fallback. The browser can upload frames to the API for fallback analysis and reference matching. Clear this with the operator before use. Render cannot open the laptop webcam directly.
- [ ] Repeat 20 starts/stops and a 30-minute stream with the intended viewers on staging. Compare authenticated `memory_bytes.container`, `container_peak` and `container_limit` with Render metrics. Require sustained usage below 75–80% of the confirmed limit, no restarts, no growing backlog and worker counts returning to baseline. Missing readings leave this gate open. Never copy signed media URLs or authorization headers into screenshots.
- [ ] Test a short outage and recovery. Keep the local rehearsal running with a separate login. Do not promise cloud synchronization for local data.

## Presentation and recovery

1. Sign in, show the dashboard, open Monitor, select the laptop camera and click **Start Laptop Camera**. Check actual motion and the detector label. Explain the input source and any server processing.
2. Show a snapshot, resume and stop. Demonstrate the fixture separately and identify it as prerecorded. Inspect an authorized event and its evidence if available. An empty event list is valid. Never manufacture a live incident.
3. Visit settings, return to the dashboard, close extra tabs, verify the stream worker retires, and sign out.
4. If the API fails, stop the camera and check `/health`, then `/ready`. Allow for a cold start. Retry once after readiness and sign in again if the session expired. Check the configured origin, WSS, model path, database availability and logs. A 409 indicates an offline or missing source, 413 an oversized upload, 429 a busy processor. Reduce concurrent viewers and retry after the indicated delay.
5. If recovery is slow, switch to the prepared local URL and identify the change. For repeated crashes or memory pressure, preserve logs and metrics, then use the approved previous Render deploy and Vercel production deployment. Verify compatibility with the additive database column before rollback. Never reset the database, rotate keys to fix startup, or switch off access checks.
