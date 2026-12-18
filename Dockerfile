# BuildKit prunes the unused Node stage for split Render/Vercel hosting.
ARG IBVAP_SERVE_FRONTEND=true
FROM python:3.12.8-slim-bookworm AS ui-false
RUN mkdir -p /src/frontend/dist

FROM node:22.20.0-bookworm-slim AS ui-true
WORKDIR /src/frontend
ARG VITE_API_BASE=/
ARG VITE_DEMO_MODE=false
ENV VITE_API_BASE=${VITE_API_BASE} \
    VITE_DEMO_MODE=${VITE_DEMO_MODE}
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --ignore-scripts
COPY frontend/ ./
RUN npm run build

FROM ui-${IBVAP_SERVE_FRONTEND} AS selected-ui

FROM python:3.12.8-slim-bookworm
ARG IBVAP_SERVE_FRONTEND
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MALLOC_ARENA_MAX=2 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    IBVAP_ORT_THREADS=1 \
    OPENCV_IO_MAX_IMAGE_PIXELS=16777216 \
    IBVAP_ENV=production \
    IBVAP_SERVE_FRONTEND=${IBVAP_SERVE_FRONTEND} \
    HOST=0.0.0.0 \
    PORT=8000
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 \
    && rm -rf /var/lib/apt/lists/*

COPY ibvap-backend/requirements.lock ./ibvap-backend/requirements.lock
RUN python -m pip install --no-cache-dir -r ibvap-backend/requirements.lock
COPY ibvap-backend/app ./ibvap-backend/app
COPY ibvap-backend/fixtures ./ibvap-backend/fixtures
COPY ibvap-backend/models ./ibvap-backend/models
COPY ibvap-backend/yolo_weights.onnx ./ibvap-backend/yolo_weights.onnx
COPY --from=selected-ui /src/frontend/dist ./frontend/dist

WORKDIR /app/ibvap-backend
EXPOSE 8000
CMD ["sh", "-c", "exec python -m uvicorn app.main:app --workers 1 --no-access-log --timeout-graceful-shutdown 15 --host 0.0.0.0 --port ${PORT:-8000}"]
