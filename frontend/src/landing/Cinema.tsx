import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { chapters, frameUrl, optics, views } from './content';
import { Launch } from './navigation';

function useMedia(query: string) {
  const subscribe = (change: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  };
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

function ChapterCopy({ index }: { index: number }) {
  const chapter = chapters[index];
  const Heading = index === 0 ? 'h1' : 'h2';
  return <>
    <div className="ib-kicker"><span aria-hidden="true" />{chapter.label}</div>
    <Heading>{chapter.title[0]}<br />{chapter.title[1]}<em>{chapter.title[2]}</em></Heading>
    <p>{chapter.copy}</p>
  </>;
}

function Actions({ index }: { index: number }) {
  return <div className="ib-actions">
    <Launch />
    {index !== 4 && <a className="ib-button ib-secondary" href="#platform">Explore Platform</a>}
  </div>;
}

function Still({ index }: { index: number }) {
  const [missing, setMissing] = useState(false);
  const src = index === 3 ? views[0].image : frameUrl('mobile', Math.round([0, .30, .52, .70, 1][index] * (optics.mobile - 1)));
  if (missing) return <div className="ib-static-fallback ib-still" aria-hidden="true"><div className="ib-fallback-optic"><span /></div></div>;
  return <img className={index === 3 ? 'ib-still ib-still-ui' : 'ib-still'} src={src} alt="" onError={() => setMissing(true)} loading={index === 0 ? 'eager' : 'lazy'} width="500" height="500" />;
}

export function Cinema() {
  const host = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [current, setCurrent] = useState(0);
  const [failed, setFailed] = useState(false);
  const reduce = useMedia('(prefers-reduced-motion: reduce), (max-height: 530px), (max-width: 650px) and (max-height: 680px)');
  const mobile = useMedia('(max-width: 850px)');
  const isStatic = reduce || failed;
  useEffect(() => {
    if (isStatic || !host.current || !canvas.current) return;
    let disposed = false;
    let teardown: (() => void) | undefined;
    import('./cinemaMotion').then(({ attachCinema }) => {
      if (!disposed && host.current && canvas.current) teardown = attachCinema(host.current, canvas.current, mobile ? 'mobile' : 'desktop', setCurrent);
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; teardown?.(); };
  }, [mobile, isStatic]);

  function jump(index: number) {
    if (!host.current) return;
    if (index >= chapters.length) { document.getElementById('workflow')?.scrollIntoView(); return; }
    const stage = host.current.querySelector<HTMLElement>('.ib-stage')!;
    const start = window.scrollY + host.current.getBoundingClientRect().top - parseFloat(getComputedStyle(stage).top);
    const progress = index === 0 ? 0 : (index + .42) / chapters.length;
    window.scrollTo({ top: start + (host.current.offsetHeight - stage.offsetHeight) * progress, behavior: 'instant' });
  }

  if (isStatic) return <section className="ib-static-story" id="experience" aria-label="The five chapters of IBVAP">
    {chapters.map((chapter, i) => <article className="ib-wrap ib-static-chapter" key={chapter.name}>
      <div><ChapterCopy index={i} />{(i === 0 || i === 4) && <Actions index={i} />}</div><Still index={i} />
    </article>)}
  </section>;

  return <section ref={host} className="ib-story" id="experience" aria-label="IBVAP cinematic experience">
    <div className="ib-stage">
      <div className="ib-wrap ib-stage-layout">
        <div className="ib-copy-area">
          {chapters.map((chapter, i) => <div className="ib-chapter" key={chapter.name} aria-hidden={i !== current}>
            <ChapterCopy index={i} />
          </div>)}
          <Actions index={current} />
        </div>
        <figure className="ib-visual" aria-label={chapters[current].graphic}
          onPointerMove={event => {
            if (event.pointerType !== 'mouse') return;
            const node = event.currentTarget;
            const rect = node.getBoundingClientRect();
            node.style.setProperty('--ib-tilt-x', `${((event.clientX - rect.left) / rect.width - .5) * 5}deg`);
            node.style.setProperty('--ib-tilt-y', `${(.5 - (event.clientY - rect.top) / rect.height) * 4}deg`);
          }}
          onPointerLeave={event => { event.currentTarget.style.removeProperty('--ib-tilt-x'); event.currentTarget.style.removeProperty('--ib-tilt-y'); }}>
          <div className="ib-artwork">
            <div className="ib-model">
              <div className="ib-fallback-optic" aria-hidden="true"><span /></div>
              <picture><source media="(max-width:850px)" srcSet={frameUrl('mobile', 0)} /><img className="ib-poster" src={optics.poster} alt="" width="1024" height="1024"
                onError={event => { event.currentTarget.previousElementSibling?.removeAttribute('srcset'); }}
                onLoad={event => event.currentTarget.closest('.ib-model')?.setAttribute('data-poster', '')} /></picture>
              <canvas ref={canvas} className="ib-frames" aria-hidden="true" />
            </div>
            <img className="ib-cinema-preview" src={views[0].image} width="1440" height="900" alt="" loading="lazy" />
          </div>
          <figcaption className="ib-optic-caption" aria-hidden="true"><i />{chapters[current].detail}</figcaption>
        </figure>
      </div>
      <div className="ib-wrap ib-story-controls">
        <div className="ib-story-position"><button type="button" onClick={() => jump(current + 1)}><span className="ib-scroll-symbol" aria-hidden="true" />Scroll to explore</button>
          <span aria-label={`Chapter ${current + 1} of 5`}><b>0{current + 1}</b> / 05</span></div>
        <nav className="ib-rail" aria-label="Cinematic chapters">
          {chapters.map((chapter, i) => <button type="button" key={chapter.name} aria-current={i === current ? 'step' : undefined}
            aria-label={`Chapter ${i + 1}, ${chapter.name}`} onClick={() => jump(i)}>
            <span className="ib-segment"><i className="ib-segment-fill" /></span>
            <span className="ib-rail-label"><small>0{i + 1}</small>{chapter.name}</span>
          </button>)}
        </nav>
      </div>
    </div>
  </section>;
}
