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
    <div className="flex-1 p-6 flex flex-col gap-6 w-full max-w-4xl animate-in fade-in duration-150">
      {/* Header skeleton */}
      <div className="flex flex-col gap-3 pb-4 border-b border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-20 rounded-lg" />
          <div className="flex items-center gap-2">
            <Skeleton className="w-8 h-8 rounded-xl" />
            <Skeleton className="w-16 h-8 rounded-xl" />
            <Skeleton className="w-16 h-8 rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-7 w-2/3 rounded-lg" />
        <Skeleton className="h-3 w-40 rounded-md" />
      </div>

      {/* Fields skeleton */}
      <div className="flex flex-col gap-4">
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
