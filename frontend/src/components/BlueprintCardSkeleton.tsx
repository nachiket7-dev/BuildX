export function BlueprintCardSkeleton() {
  return (
    <div
      className="rounded-xl bg-surface-1 border border-default flex flex-col justify-between min-h-[340px] overflow-hidden"
      aria-hidden
    >
      <div className="p-5 bg-bg-surface2/60 border-b border-default">
        <div className="skeleton h-2.5 w-24 rounded mb-4" />
        <div className="grid grid-cols-3 gap-2.5">
          <div className="skeleton h-14 rounded-lg" />
          <div className="skeleton h-14 rounded-lg" />
          <div className="skeleton h-14 rounded-lg" />
        </div>
      </div>
      <div className="p-5 flex-1 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="skeleton h-3 w-20 rounded" />
            <div className="skeleton h-3 w-24 rounded" />
          </div>
          <div className="skeleton h-5 w-2/3 rounded mb-2.5" />
          <div className="skeleton h-3.5 w-full rounded mb-1.5" />
          <div className="skeleton h-3.5 w-4/5 rounded" />
        </div>
        <div className="pt-4 mt-4 border-t border-default flex justify-between items-center gap-2">
          <div className="skeleton h-8 w-28 rounded-lg" />
          <div className="skeleton h-8 w-24 rounded-lg" />
        </div>
      </div>
    </div>
  );
}
