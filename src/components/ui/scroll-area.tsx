'use client';

import { ScrollArea as BaseScrollArea } from '@base-ui/react/scroll-area';
import type { ReactNode } from 'react';

export function ScrollArea({
  label,
  children,
  className = '',
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <BaseScrollArea.Root className="flex min-h-0 flex-col">
      <BaseScrollArea.Viewport
        role="group"
        aria-label={label}
        onKeyDown={(event) => {
          if (event.code === 'Space' && event.target === event.currentTarget)
            event.stopPropagation();
        }}
        className={`min-h-0 overscroll-contain focus-ring [--focus-ring-offset:-2px] ${className}`}
      >
        <BaseScrollArea.Content style={{ minWidth: 0 }}>{children}</BaseScrollArea.Content>
      </BaseScrollArea.Viewport>
      <BaseScrollArea.Scrollbar className="group z-10 w-4 py-3">
        <BaseScrollArea.Thumb className="mx-auto w-1 rounded-pill bg-fg-3 transition-colors group-hover:bg-aurora group-data-[scrolling]:bg-aurora-dim forced-colors:bg-[CanvasText]" />
      </BaseScrollArea.Scrollbar>
    </BaseScrollArea.Root>
  );
}
