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

const mobileQuery = '(max-width: 850px)';

function chapterAttributes(index: number) {
  return {
    'data-chapter-tier': index === 0 ? 'hero' : index === 4 ? 'frontier' : 'feature',
    'data-bg': index === 0 || index === 4 ? 'mountain' : undefined,
  } as const;
}

function ChapterCopy({ index }: { index: number }) {
  const chapter = chapters[index];
  const Heading = index === 0 ? 'h1' : 'h2';
  return <>
    <div className="ib-kicker"><span aria-hidden="true" />{chapter.label}</div>
    <Heading>{chapter.title[0]}<br /><span className="ib-heading-accent">{chapter.title[1]}</span></Heading>
    <p>{chapter.copy}</p>
    {(index === 0 || index === 3) && <div className="ib-actions">
      {index === 0 && <Launch />}
      <a className="ib-button ib-secondary" href="#platform">Explore Platform</a>
    </div>}
  </>;
}

// The stills also serve as an independent fallback while a new seek decodes.
function SceneImage({ index, priority = false }: { index: number; priority?: boolean }) {
  let src: string, small: string;
  if (index === 0 || index === 4) {
    const name = index === 0 ? 'camera' : 'ridgeline';
    src = '/landing/frontier/' + name + '.webp';
    small = '/landing/frontier/' + name + '-mobile.webp';
  } else if (index === 3) {
    src = small = views[0].image;
  } else {
    const progress = index === 1 ? .30 : .52;
    src = frameUrl('desktop', Math.round(progress * (optics.desktop - 1)));
    small = frameUrl('mobile', Math.round(progress * (optics.mobile - 1)));
  }
  const [fallback, setFallback] = useState(false);
  const [missing, setMissing] = useState(false);
  const independentStill = index === 2 ? '/landing/optics/processor.webp' : optics.poster;
  function recover() {
    if (!fallback && (index === 1 || index === 2)) setFallback(true);
    else setMissing(true);
  }
  return <picture className={'ib-scene-image ib-image-' + index} data-missing={missing || undefined}>
    {missing ? <span className="ib-art-unavailable">Illustration unavailable</span> : <>
      {!fallback && <source media={mobileQuery} srcSet={small} />}
      <img src={fallback ? independentStill : src} alt="" loading={priority ? 'eager' : 'lazy'} {...(priority ? { fetchpriority: 'high' } : {})}
        decoding="async" onError={recover} />
    </>}
  </picture>;
}

function StaticStory() {
  return <section className="ib-static-story" id="experience" aria-label="BorderGuard AI chapters">
    {chapters.map((chapter, i) => <article className="ib-static-chapter" key={chapter.name} {...chapterAttributes(i)}>
      <div className="ib-wrap ib-static-content"><ChapterCopy index={i} /></div>
      <figure className="ib-static-visual" aria-label={chapter.graphic}>
        <SceneImage index={i} priority={i === 0} />
        <figcaption className="ib-optic-caption">{chapter.detail}</figcaption>
      </figure>
    </article>)}
  </section>;
}

export function Cinema() {
  const host = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const reduce = useMedia('(prefers-reduced-motion: reduce), (max-height: 530px), (max-width: 650px) and (max-height: 690px)');
  const mobile = useMedia(mobileQuery);
  const isStatic = reduce || failed;
  useEffect(() => {
    if (isStatic || !host.current || !canvas.current) return;
    let disposed = false;
    let teardown: (() => void) | undefined;
    import('./cinemaMotion').then(({ attachCinema }) => {
      if (!disposed && host.current && canvas.current) teardown = attachCinema(host.current, canvas.current, mobile ? 'mobile' : 'desktop');
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; teardown?.(); };
  }, [mobile, isStatic]);

  if (isStatic) return <StaticStory />;

  return <section ref={host} className="ib-story" id="experience" aria-label="BorderGuard AI cinematic experience" data-chapter="0">
    <div className="ib-stage">
      <div className="ib-cinema-field">
        <figure className="ib-visual" aria-label={chapters[0].graphic}>
          <div className="ib-scene ib-frontier"><SceneImage index={0} priority /></div>
          <div className="ib-scene ib-optical"><div className="ib-model">
            <SceneImage index={1} priority /><SceneImage index={2} />
            <canvas ref={canvas} className="ib-frames" aria-hidden="true" />
          </div></div>
          <div className="ib-scene ib-workspace-scene"><SceneImage index={3} priority /></div>
          <div className="ib-scene ib-ridgeline"><SceneImage index={4} /></div>
          <figcaption className="ib-optic-caption">{chapters[0].detail}</figcaption>
        </figure>
        <div className="ib-wrap ib-stage-layout">
          <div className="ib-copy-area">{chapters.map((chapter, i) => <div className="ib-chapter" key={chapter.name} {...chapterAttributes(i)} hidden={i !== 0} aria-hidden={i !== 0}>
            <ChapterCopy index={i} />
          </div>)}</div>
        </div>
      </div>
    </div>
  </section>;
}
