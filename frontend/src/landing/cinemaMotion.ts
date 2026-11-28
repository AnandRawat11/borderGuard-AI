import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { chapters, type FrameSize } from './content';
import { createFramePlayer } from './framePlayer';

gsap.registerPlugin(ScrollTrigger);

const unit = (value: number) => Math.min(1, Math.max(0, value));
function ramp(value: number, start: number, end: number) {
  const t = unit((value - start) / (end - start));
  return t * t * (3 - 2 * t);
}

export function attachCinema(host: HTMLElement, canvas: HTMLCanvasElement, size: FrameSize) {
  const stage = host.querySelector<HTMLElement>('.ib-stage')!;
  const figure = host.querySelector<HTMLElement>('.ib-visual')!;
  const caption = figure.querySelector<HTMLElement>('figcaption')!;
  const count = host.querySelector<HTMLElement>('.ib-chapter-count')!;
  const numeral = count.querySelector('b')!;
  const nextLabel = host.querySelector<HTMLElement>('.ib-next-chapter span:last-child')!;
  const texts = Array.from(host.querySelectorAll<HTMLElement>('.ib-chapter'));
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.ib-rail button'));
  const fills = Array.from(host.querySelectorAll<HTMLElement>('.ib-segment-fill'));
  const player = createFramePlayer(canvas, size);
  const clock = { progress: 0 };
  let active = -1;
  let distance = 1;
  let inView = false;
  let needFrames = false;
  let disposed = false;

  const visibility = () => player.show(needFrames && inView && !document.hidden);
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    visibility();
  });
  observer.observe(stage);
  document.addEventListener('visibilitychange', visibility);

  function setChapter(index: number) {
    const focusWasInside = active >= 0 && texts[active].contains(document.activeElement);
    const chapter = chapters[index];
    // hidden removes the entire inactive subtree from painting, hit testing and tab order.
    texts.forEach((text, i) => {
      text.hidden = i !== index;
      text.setAttribute('aria-hidden', String(i !== index));
      if (i === index) buttons[i].setAttribute('aria-current', 'step');
      else buttons[i].removeAttribute('aria-current');
    });
    active = index;
    host.dataset.chapter = String(index);
    caption.textContent = chapter.detail;
    figure.setAttribute('aria-label', chapter.graphic);
    count.setAttribute('aria-label', 'Chapter ' + (index + 1) + ' of ' + chapters.length);
    numeral.textContent = '0' + (index + 1);
    nextLabel.textContent = index === chapters.length - 1 ? 'Continue to workflow' : 'Scroll to explore';
    if (focusWasInside) buttons[index].focus({ preventScroll: true });
  }

  function render() {
    const p = clock.progress;
    // Native scrolling resolves to whole CSS pixels. Snap only a half-pixel
    // radius at a chapter boundary, so normalized anchor seeks round consistently.
    const position = p * chapters.length;
    const boundary = Math.round(position);
    const settled = Math.abs(position - boundary) <= .51 * chapters.length / distance ? boundary : position;
    const index = Math.min(chapters.length - 1, Math.floor(settled));
    if (index !== active) setChapter(index);
    const age = settled - index;
    const enter = index === 0 ? 1 : ramp(age, 0, .14);
    const leave = index === chapters.length - 1 ? 0 : ramp(age, .87, 1);
    texts[index].style.transform = 'translateY(' + (5 * (1 - enter) - 4 * leave) + 'px)';
    texts[index].style.opacity = String(1 - .13 * (1 - enter + leave));
    fills.forEach((fill, i) => {
      const transform = 'scaleX(' + unit(settled - i) + ')';
      if (fill.style.transform !== transform) fill.style.transform = transform;
    });

    const firstCut = ramp(p, .147, .212);
    const workspaceCut = ramp(p, .554, .621);
    const horizonCut = ramp(p, .759, .816);
    const optics = firstCut * (1 - workspaceCut);
    const workspace = workspaceCut * (1 - horizonCut);
    stage.style.setProperty('--ib-frontier', String(1 - firstCut));
    stage.style.setProperty('--ib-camera-scale', String(1 + .08 * ramp(p, 0, .212)));
    stage.style.setProperty('--ib-optics', String(optics));
    stage.style.setProperty('--ib-preview', String(workspace));
    stage.style.setProperty('--ib-preview-y', (11 * (1 - workspaceCut)) + 'deg');
    stage.style.setProperty('--ib-preview-scale', String(.90 + .10 * workspaceCut));
    stage.style.setProperty('--ib-horizon', String(horizonCut));
    stage.style.setProperty('--ib-horizon-scale', String(1.045 - .045 * ramp(p, .76, 1)));
    host.dataset.progress = p.toFixed(6);

    const needsOptics = p >= .12 && p <= .63;
    player.seek(.18 + .37 * ramp(p, .13, .535));
    if (needsOptics !== needFrames) {
      needFrames = needsOptics;
      visibility();
    }
  }

  const timeline = gsap.timeline({ paused: true }).to(clock, { progress: 1, duration: 1, ease: 'none', onUpdate: render });
  const trigger = ScrollTrigger.create({
    trigger: host, animation: timeline, scrub: true,
    start: () => 'top top+=' + parseFloat(getComputedStyle(stage).top),
    end: () => {
      distance = Math.max(1, host.offsetHeight - stage.offsetHeight);
      return '+=' + distance;
    },
    onRefresh: render,
  });
  render();
  document.fonts.ready.then(() => { if (!disposed) trigger.refresh(); });
  return () => {
    disposed = true;
    trigger.kill();
    timeline.kill();
    observer.disconnect();
    document.removeEventListener('visibilitychange', visibility);
    player.dispose();
    stage.removeAttribute('style');
    texts.forEach(text => text.removeAttribute('style'));
    fills.forEach(fill => fill.removeAttribute('style'));
  };
}
