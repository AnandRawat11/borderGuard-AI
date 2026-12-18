"""Run a loopback fixture soak without reading the deployment .env or database.

Run from the backend with its locked dependencies. The default tests 20 cycles
and a 30-minute stream. Use --seconds 30 for a short smoke check.
"""
import argparse
from contextlib import ExitStack
import ctypes
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request


def isolated_run(seconds):
    source = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory(prefix="borderguard-soak-") as folder:
        root = Path(folder)
        shutil.copytree(source / "app", root / "app", ignore=shutil.ignore_patterns(
            "__pycache__", ".env*", ".aes_key", "*.db*", "*.sqlite*"))
        (root / "fixtures").mkdir()
        shutil.copy2(source / "fixtures/test_crossing.mp4", root / "fixtures")
        shutil.copy2(source / "yolo_weights.onnx", root)
        runner = root / "run_fixture.py"
        shutil.copy2(__file__, runner)
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith(
            ("IBVAP_", "SUPABASE_", "DATABASE_", "PYTHONPATH", "PG"))}
        env.update(
            IBVAP_ENV="development", DATABASE_URL="sqlite:///./test.db",
            IBVAP_SEED_DEMO_USERS="true", IBVAP_SEED_DEMO_ALERTS="false",
            IBVAP_DEMO_ADMIN_PASSWORD=secrets.token_hex(20),
            IBVAP_DEMO_OPERATOR_PASSWORD=secrets.token_hex(20),
            IBVAP_DEMO_SUPERVISOR_PASSWORD=secrets.token_hex(20),
            IBVAP_JWT_SECRET=secrets.token_hex(32), IBVAP_ENABLE_SIMULATION="false",
            IBVAP_ALLOW_GUEST_OPERATOR="false", IBVAP_ALLOW_REGISTRATION="false",
            IBVAP_STREAM_ON_DEMAND="true", IBVAP_STREAM_IDLE_SECONDS="15",
            LOW_MEMORY_MODE="true", IBVAP_ORT_THREADS="1",
            NO_PROXY="127.0.0.1,localhost", no_proxy="127.0.0.1,localhost",
        )
        subprocess.run([sys.executable, str(runner), "--seconds", str(seconds)],
                       cwd=root, env=env, check=True)


def memory():
    if sys.platform == "win32":
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [("size", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in
                "peak rss peak_paged paged peak_nonpaged nonpaged commit peak_commit".split()]

        counters = Counters()
        if not ctypes.windll.psapi.GetProcessMemoryInfo(
                ctypes.c_void_p(-1), ctypes.byref(counters), ctypes.sizeof(counters)):
            raise ctypes.WinError()
        return {"rss": counters.rss, "peak_rss": counters.peak}
    from app.video_stream import memory_snapshot
    return memory_snapshot()


def exercise(seconds):
    import uvicorn
    from websockets.sync.client import connect

    start = time.monotonic()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        os.environ["PORT"] = str(port)
        base = f"http://127.0.0.1:{port}"
        token = ""
        client = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def request(path, data=None, stream=False):
            req = urllib.request.Request(
                base + path, None if data is None else json.dumps(data).encode(),
                {"Content-Type": "application/json", "Authorization": "Bearer " + token})
            response = client.open(req, timeout=45)
            if stream:
                return response
            with response:
                return json.load(response)

        def sample(phase, **extra):
            print(json.dumps(dict(phase=phase, elapsed_s=round(time.monotonic() - start, 3),
                                  cpu_s=time.process_time(), threads=threading.active_count(),
                                  memory_bytes=memory(), **extra)), flush=True)

        config = uvicorn.Config("app.main:app", host="127.0.0.1", port=port,
                                log_level="warning", access_log=False)
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            while not server.started:
                if not thread.is_alive() or time.monotonic() - start > 60:
                    raise RuntimeError("Startup failed or exceeded 60 seconds")
                time.sleep(0.01)
            request("/health")
            sample("startup")
            time.sleep(4)
            sample("idle")
            token = request("/auth/login", dict(
                username="admin", password=os.environ["IBVAP_DEMO_ADMIN_PASSWORD"]))["accessToken"]
            sample("login")
            request("/cameras")
            request("/alerts?include_snapshots=false")
            sample("dashboard")
            from app import video_stream as video
            assert video.get_detector_instance().session is not None
            sample("model")
            fixture = str(Path("fixtures/test_crossing.mp4").resolve())

            def subscribe():
                grant = request("/cameras/cam-2/media-grant", {})["grant"]
                return request("/cameras/cam-2/stream?grant=" + grant, stream=True)

            for cycle in range(20):
                worker = video.get_or_create_worker("cam-2", fixture)
                if cycle == 0:
                    sample("activation")
                until = time.monotonic() + 10
                while not worker.processed_frames and time.monotonic() < until:
                    time.sleep(0.05)
                assert worker.processed_frames and not worker.last_detector_error
                grant = request("/api/alerts/websocket-grant", {})["grant"]
                with connect(f"ws://127.0.0.1:{port}/ws/alerts?grant=" + grant,
                             proxy=None) as ws, ExitStack() as stack:
                    for viewer in range(2):
                        stream = stack.enter_context(subscribe())
                        assert b"\xff\xd8" in stream.read(512)
                        if cycle == 0:
                            sample("viewer", count=viewer + 1)
                    if cycle == 0:
                        time.sleep(5)
                        sample("stream")
                        assert json.loads(ws.recv(timeout=5))["event"] == "telemetry_update"
                video.stop_worker("cam-2")
                time.sleep(0.2)
                assert worker.cap is None and not worker._capture_thread.is_alive()
                assert not worker._process_thread.is_alive()
                del worker
                sample("stop", cycle=cycle + 1)
            times = []
            for _ in range(30):
                before = time.monotonic()
                request("/cameras")
                times.append(1000 * (time.monotonic() - before))
            time.sleep(5)
            sample("released", median_ms=statistics.median(times))
            worker = video.get_or_create_worker("cam-2", fixture)
            began = time.monotonic()
            deadline = began + seconds
            last = longest = 0
            while time.monotonic() < deadline:
                with subscribe() as stream:
                    refresh = min(deadline, time.monotonic() + 225)
                    while time.monotonic() < refresh:
                        interval_start = time.monotonic()
                        until = min(refresh, interval_start + 15)
                        while time.monotonic() < until:
                            before = time.monotonic()
                            if not stream.read(8192):
                                raise RuntimeError("Stream ended early")
                            longest = max(longest, time.monotonic() - before)
                        for path in ("/health", "/cameras", "/alerts?include_snapshots=false"):
                            request(path)
                        assert worker.running and worker.viewers and not worker.last_detector_error
                        if worker.processed_frames <= last and time.monotonic() - interval_start > 2:
                            raise RuntimeError("Worker made no progress")
                        last = worker.processed_frames
                        sample("running", processed=last, longest_read_s=longest)
            sample("finished", duration_s=time.monotonic() - began)
            time.sleep(20)
            assert not worker.running and not worker.viewers and worker.cap is None and not video.workers
            sample("reaped")
        finally:
            server.should_exit = True
            thread.join(20)
            assert not thread.is_alive()
            sample("shutdown")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=1800)
    args = parser.parse_args()
    if args.seconds < 1 or not __debug__:
        parser.error("Use positive seconds and run without Python optimization flags")
    if (Path(__file__).name == "run_fixture.py" and Path.cwd() == Path(__file__).resolve().parent
            and os.environ.get("DATABASE_URL") == "sqlite:///./test.db"
            and not Path(".env").exists() and Path.cwd().name.startswith("borderguard-soak-")):
        exercise(args.seconds)
    else:
        isolated_run(args.seconds)
