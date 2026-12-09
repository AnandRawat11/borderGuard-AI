import './BrandLogo.css';

type BrandLogoSize = 'standard' | 'compact' | 'toolbar' | 'emblem';

export function BrandLogo({ size = 'standard' }: { size?: BrandLogoSize }) {
  return (
    <span className={`brand-logo brand-logo--${size}`} role="img" aria-label="BorderGuard AI">
      {/* Frame the visible eagle within the original, square favicon artwork. */}
      <svg className="brand-logo__eagle" viewBox="0 12 259 237" width="259" height="237" aria-hidden="true">
        <image href="/landing/logo-emblem.png" width="264" height="264" />
      </svg>
      {size !== 'emblem' && (
        <span className="brand-logo__type" aria-hidden="true">
          <span className="brand-logo__name">BorderGuard <span>AI</span></span>
        </span>
      )}
    </span>
  );
}
