export function BlueprintLoadingSkeleton() {
  return (
    <section
      className="flex-1 px-4 sm:px-6 py-8 sm:py-10 max-w-[1180px] mx-auto w-full"
      aria-busy="true"
      aria-label="Loading blueprint"
    >
      <div className="skeleton h-10 w-2/3 max-w-md mb-4 rounded-lg" />
      <div className="skeleton h-4 w-full max-w-2xl mb-2 rounded" />
      <div className="skeleton h-4 w-4/5 max-w-xl mb-8 rounded" />
      <div className="flex flex-wrap gap-2 mb-8">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-7 w-24 rounded-full" />
        ))}
      </div>
      <div className="flex gap-2 mb-6 overflow-hidden">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="skeleton h-9 w-20 rounded-lg flex-shrink-0" />
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-default bg-surface-1 p-5 space-y-3">
          <div className="skeleton h-3.5 w-1/3 rounded" />
          <div className="skeleton h-28 w-full rounded-lg" />
          <div className="skeleton h-3.5 w-3/4 rounded" />
        </div>
        <div className="rounded-xl border border-default bg-surface-1 p-5 space-y-3">
          <div className="skeleton h-3.5 w-1/2 rounded" />
          <div className="skeleton h-28 w-full rounded-lg" />
          <div className="skeleton h-3.5 w-2/3 rounded" />
        </div>
      </div>
    </section>
  );
}
