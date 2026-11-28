import { useEffect, useRef, useState } from 'react';
import { dashboard, navigation, signIn } from './content';

export function Brand() {
  return <a className="ib-brand" href="#top" aria-label="BorderGuard AI home">
    <img width="36" height="36" src="/landing/brandmark.svg" alt="" />
    <span>BorderGuard <b>AI</b></span>
  </a>;
}

export function Launch({ small = false }: { small?: boolean }) {
  return <a className={`ib-button ib-primary${small ? ' ib-small' : ''}`} href={dashboard}>
    Launch Dashboard
  </a>;
}

export function Navigation() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const elements = navigation.map(item => document.querySelector(item.href)).filter((el): el is Element => !!el);
    const update = () => {
      header.current?.toggleAttribute('data-scrolled', window.scrollY > 8);
      const section = elements.find(el => {
        const rect = el.getBoundingClientRect();
        return rect.top <= innerHeight * .4 && rect.bottom > innerHeight * .4;
      });
      setCurrent(window.scrollY > 80 && section ? '#' + section.id : '');
    };
    const observer = new IntersectionObserver(update, { rootMargin: '-39% 0px -59% 0px' });
    elements.forEach(el => observer.observe(el));
    const top = document.getElementById('ib-start');
    const topObserver = new IntersectionObserver(update);
    if (top) topObserver.observe(top);
    update();
    return () => { observer.disconnect(); topObserver.disconnect(); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); toggle.current?.focus(); }
    };
    const outside = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !header.current?.contains(event.target)) setOpen(false);
    };
    const desktop = window.matchMedia('(min-width: 901px)');
    const resize = () => { if (desktop.matches) setOpen(false); };
    document.addEventListener('keydown', close);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    desktop.addEventListener('change', resize);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      desktop.removeEventListener('change', resize);
    };
  }, [open]);
  return <header className="ib-nav" ref={header}>
    <div className="ib-wrap ib-nav-inner">
      <Brand />
      <button type="button" ref={toggle} className="ib-menu-toggle" aria-expanded={open} aria-controls="ib-navigation"
        aria-label={open ? 'Close navigation' : 'Open navigation'} onClick={() => setOpen(!open)}>
        <span aria-hidden="true" className="ib-menu-strokes" />
      </button>
      <nav id="ib-navigation" aria-label="Main navigation" data-open={open} onClick={() => setOpen(false)}>
        {navigation.map(link => <a key={link.href} href={link.href} aria-current={current === link.href ? 'location' : undefined}>{link.title}</a>)}
        <a className="ib-mobile-login" href={signIn}>Login</a>
        <a className="ib-mobile-launch" href={dashboard}>Launch Dashboard</a>
      </nav>
      <div className="ib-nav-actions"><a className="ib-login" href={signIn}>Login</a><Launch small /></div>
    </div>
  </header>;
}
