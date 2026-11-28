import { frameUrl, optics, type FrameSize } from './content';

// Only nearby decoded frames stay referenced. A seek replaces the preload queue.
export function createFramePlayer(canvas: HTMLCanvasElement, size: FrameSize) {
  const context = canvas.getContext('2d');
  const last = optics[size] - 1;
  const radius = size === 'mobile' ? 3 : 5;
  const decoded = new Map<number, HTMLImageElement>();
  const loading = new Map<number, HTMLImageElement>();
  const failed = new Set<number>();
  let target = 0;
  let direction = 1;
  let drawn = -1;
  let visible = false;
  let disposed = false;

  function paint() {
    if (!context || !visible || !decoded.size) return;
    let nearest = -1;
    for (const key of decoded.keys()) {
      if (nearest < 0 || Math.abs(key - target) < Math.abs(nearest - target)) nearest = key;
    }
    if (drawn === nearest) return;
    const image = decoded.get(nearest)!;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    drawn = nearest;
    canvas.parentElement?.setAttribute('data-painted', '');
    canvas.style.opacity = '1';
  }

  function trim() {
    const max = radius * 2 + 3;
    if (decoded.size <= max) return;
    const furthest = [...decoded.keys()].sort((a, b) => Math.abs(b - target) - Math.abs(a - target));
    for (const key of furthest.slice(0, decoded.size - max)) decoded.delete(key);
  }

  function load(index: number) {
    const image = new Image();
    image.decoding = 'async';
    loading.set(index, image);
    const finish = (ok: boolean) => {
      if (disposed) return;
      loading.delete(index);
      if (ok) decoded.set(index, image);
      else failed.add(index);
      trim();
      paint();
      schedule();
    };
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    image.src = frameUrl(size, index);
  }

  function schedule() {
    if (disposed || !visible || !context) return;
    const queue = [target];
    const distance = target === 0 ? 1 : radius;
    for (let offset = 1; offset <= distance; offset++) {
      queue.push(target + direction * offset, target - direction * offset);
    }
    for (const index of queue) {
      if (loading.size >= 3) break;
      if (index >= 0 && index <= last && !decoded.has(index) && !loading.has(index) && !failed.has(index)) load(index);
    }
  }

  const resize = () => {
    const resolution = Math.max(1, Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 1.5)));
    if (canvas.width !== resolution || canvas.height !== resolution) {
      canvas.width = canvas.height = resolution;
      drawn = -1;
      paint();
    }
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return {
    seek(progress: number) {
      const next = Math.max(0, Math.min(last, Math.round(progress * last)));
      if (next === target) return;
      direction = Math.sign(next - target);
      target = next;
      paint();
      schedule();
    },
    show(value: boolean) {
      visible = value;
      if (visible) { paint(); schedule(); }
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      for (const image of loading.values()) {
        image.onload = image.onerror = null;
        image.removeAttribute('src');
      }
      loading.clear();
      decoded.clear();
      canvas.parentElement?.removeAttribute('data-painted');
      canvas.style.opacity = '0';
      canvas.width = canvas.height = 1;
    },
  };
}
