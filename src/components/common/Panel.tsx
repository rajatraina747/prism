import React from 'react';
import { cn } from '@/lib/utils';

/** The box the older pages put things in. Goes with the last of them
 * (ROADMAP, Design language). */
export function Panel({ title, children, className, action, style }: {
  title?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <div className={cn('panel', className)} style={style}>
      {(title || action) && (
        <div className="flex items-center justify-between mb-3">
          {title && <span className="panel-header mb-0">{title}</span>}
          {action}
        </div>
      )}
      {children}
    </div>
  );
}
