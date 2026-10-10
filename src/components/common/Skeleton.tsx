// ============================================================================
// File: Skeleton.tsx
// Description: Shimmer placeholder component for layout-stable loading states
//              with neutral glassmorphism and animated pulse effect.
// ============================================================================

import React from "react";

export interface SkeletonProps {
  className?: string;
}

export const Skeleton: React.FC<SkeletonProps> = ({ className = "" }) => {
  return (
    <div
      aria-hidden="true"
      className={`relative overflow-hidden bg-zinc-200 dark:bg-zinc-800 rounded-xl skeleton-shimmer ${className}`}
    />
  );
};

export const EntryListSkeleton: React.FC = () => {
  return (
    <div className="flex flex-col gap-2 p-1 w-full animate-in fade-in duration-150">
      {[1, 2, 3, 4, 5].map((idx) => (
        <div
          key={idx}
          className="flex items-center justify-between p-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50"
        >
          <div className="flex items-center gap-3 w-full">
            <Skeleton className="w-8 h-8 rounded-xl shrink-0" />
            <div className="flex flex-col gap-1.5 flex-1 min-w-0">
              <Skeleton className="h-3.5 w-3/4 rounded-md" />
              <Skeleton className="h-2.5 w-1/3 rounded-md" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export const EntryDetailSkeleton: React.FC = () => {
  return (
    <div className="flex-1 bg-zinc-50/60 dark:bg-zinc-950 flex flex-col h-full overflow-hidden animate-in fade-in duration-150">
      {/* Header skeleton */}
      <div className="p-4 sm:px-6 sm:py-3.5 sm:min-h-[100px] shrink-0 border-b border-zinc-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/60 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <Skeleton className="w-11 h-11 rounded-2xl shrink-0" />
          <div className="flex flex-col gap-2 flex-1 min-w-0">
            <Skeleton className="h-6 w-48 max-w-full rounded-lg" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-16 rounded-lg" />
              <Skeleton className="h-3 w-36 rounded-md" />
            </div>
          </div>
        </div>
        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <Skeleton className="w-8 h-8 rounded-xl" />
          <Skeleton className="w-16 h-8 rounded-xl" />
          <Skeleton className="w-16 h-8 rounded-xl" />
        </div>
      </div>

      {/* Fields skeleton */}
      <div className="p-4 sm:p-6 flex flex-col gap-4 max-w-4xl">
        {[1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-28 rounded-md" />
              <Skeleton className="h-6 w-16 rounded-lg" />
            </div>
            <Skeleton className="h-5 w-full rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
};
