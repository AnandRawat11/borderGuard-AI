import React from 'react';

interface PageHeaderProps {
  icon?: string;
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  children?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  icon,
  title,
  subtitle,
  badge,
  children,
}) => {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border-subtle shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        {icon && (
          <span className="w-8 h-8 rounded-[9px] bg-primary-surface/80 border border-primary-border/60 text-primary flex items-center justify-center shrink-0">
            <i className={`ti ${icon} text-base`} aria-hidden="true" />
          </span>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[16px] md:text-[17px] font-bold tracking-tight text-txt-primary font-display m-0 leading-snug">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle && (
            <p className="text-[11.5px] text-txt-muted m-0 mt-0.5 truncate">
              {subtitle}
            </p>
          )}
        </div>
      </div>

      {children && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {children}
        </div>
      )}
    </header>
  );
};
