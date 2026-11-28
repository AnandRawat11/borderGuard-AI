import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { chapters, type FrameSize } from './content';
import { createFramePlayer } from './framePlayer';

gsap.registerPlugin(ScrollTrigger);
const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function attachCinema(host: HTMLElement, canvas: HTMLCanvasElement, size: FrameSize, select: (index: number) => void) {
  const stage = host.querySelector<HTMLElement>('.ib-stage')!;
  const texts = Array.from(host.querySelectorAll<HTMLElement>('.ib-chapter'));
  const progressBars = Array.from(host.querySelectorAll<HTMLElement>('.ib-segment-fill'));
  const preview = host.querySelector<HTMLElement>('.ib-cinema-preview')!;
  const player = createFramePlayer(canvas, size);
  const playhead = { progress: 0 };
  let active = -1;
  const previousAlpha: number[] = [];
  const previousFill: number[] = [];
  let seen = false;
  let disposed = false;
  const visibility = () => player.show(seen && !document.hidden);
  const observer = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; visibility(); });
  observer.observe(stage);
  document.addEventListener('visibilitychange', visibility);

  function draw() {
    const p = playhead.progress;
    const position = p * chapters.length;
    const index = Math.min(chapters.length - 1, Math.floor(position));
    if (active !== index) { active = index; select(index); }
    player.seek(p);
    texts.forEach((node, i) => {
      const age = position - i;
      // Overlap the incoming and outgoing lines on either side of the chapter cut.
      const enter = i === 0 ? 1 : clamp((age + .14) / .27);
      const leave = i === chapters.length - 1 ? 1 : clamp((1.14 - age) / .27);
      const alpha = Math.min(enter, leave);
      if (alpha !== previousAlpha[i]) {
        previousAlpha[i] = alpha;
        node.style.opacity = String(alpha);
        node.style.visibility = alpha > 0 ? 'visible' : 'hidden';
        node.style.transform = `translateY(${(1 - enter) * 14 - (1 - leave) * 14}px)`;
      }
      const fill = clamp(age);
      if (fill !== previousFill[i]) {
        previousFill[i] = fill;
        progressBars[i].style.transform = `scaleX(${fill})`;
      }
    });
    const reveal = clamp((position - 2.96) / .36) * clamp((4.06 - position) / .36);
    preview.style.opacity = String(reveal);
    preview.style.transform = `perspective(850px) rotateY(${(1 - reveal) * -18}deg) scale(${.85 + .15 * reveal})`;
    canvas.parentElement!.style.setProperty('--ib-workspace', String(reveal));
  }

  const tween = gsap.to(playhead, {
    progress: 1, ease: 'none', onUpdate: draw,
    scrollTrigger: {
      trigger: host,
      start: () => `top top+=${parseFloat(getComputedStyle(stage).top)}`,
      end: () => `+=${Math.max(1, host.offsetHeight - stage.offsetHeight)}`,
      scrub: .55, invalidateOnRefresh: true,
    },
  });
  draw();
  document.fonts.ready.then(() => { if (!disposed) tween.scrollTrigger?.refresh(); });
  return () => {
    disposed = true;
    tween.scrollTrigger?.kill();
    tween.kill();
    observer.disconnect();
    document.removeEventListener('visibilitychange', visibility);
    player.dispose();
    texts.forEach(el => el.removeAttribute('style'));
    progressBars.forEach(el => el.removeAttribute('style'));
    preview.removeAttribute('style');
  };
}
