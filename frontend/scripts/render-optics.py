"""Render the landing page's original optical sculpture with Node and OpenCV.

Run with an interpreter that has numpy and opencv-python installed:
    python scripts/render-optics.py
    python scripts/render-optics.py --first 0 --last 0
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "landing" / "optics"
DESKTOP_FRAMES = 180
MOBILE_FRAMES = 90
SAMPLES = {round(i * (DESKTOP_FRAMES - 1) / (MOBILE_FRAMES - 1)): i for i in range(MOBILE_FRAMES)}


def save(image, size, target, quality):
    # Downsample premultiplied colour to keep glass edges clean on any backdrop.
    alpha = image[:, :, 3:4].astype(np.float32) / 255
    premultiplied = np.concatenate((image[:, :, :3] * alpha, alpha * 255), axis=2)
    small = cv2.resize(premultiplied, (size, size), interpolation=cv2.INTER_AREA)
    small[:, :, :3] *= 255 / np.maximum(small[:, :, 3:4], .001)
    encoded = np.rint(small).clip(0, 255).astype(np.uint8)
    if not cv2.imwrite(str(target), encoded, [cv2.IMWRITE_WEBP_QUALITY, quality]):
        raise RuntimeError(f"Could not encode {target}")
    decoded = cv2.imread(str(target), cv2.IMREAD_UNCHANGED)
    if decoded is None or decoded.shape != (size, size, 4):
        raise RuntimeError(f"Could not verify {target}")


def render_batch(first, last):
    resolution = 1100
    command = ["node", str(ROOT / "scripts" / "render-optics.mjs"), str(first), str(last), str(resolution)]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as renderer:
        for frame in range(first, last + 1):
            data = renderer.stdout.read(resolution * resolution * 4)
            if len(data) != resolution * resolution * 4:
                raise RuntimeError(f"Incomplete frame {frame}")
            image = np.frombuffer(data, dtype=np.uint8).reshape(resolution, resolution, 4)
            # Independent chapter stills keep the same composition if a seek fails.
            if frame == 54:
                save(image, 800, OUTPUT / "poster.webp", 82)
            elif frame == 93:
                save(image, 800, OUTPUT / "processor.webp", 82)
            save(image, 800, OUTPUT / "desktop" / f"frame-{frame:03}.webp", 77)
            if frame in SAMPLES:
                save(image, 480, OUTPUT / "mobile" / f"frame-{SAMPLES[frame]:03}.webp", 77)
        if renderer.wait():
            raise RuntimeError("Offline renderer failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--first", type=int, default=0)
    parser.add_argument("--last", type=int, default=179)
    args = parser.parse_args()
    if not 0 <= args.first <= args.last < DESKTOP_FRAMES:
        parser.error("Choose a frame interval between 0 and 179")
    for folder in ["desktop", "mobile"]:
        (OUTPUT / folder).mkdir(parents=True, exist_ok=True)
    cv2.setNumThreads(1)
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = [pool.submit(render_batch, i, min(i + 11, args.last)) for i in range(args.first, args.last + 1, 12)]
        for job in jobs:
            job.result()
