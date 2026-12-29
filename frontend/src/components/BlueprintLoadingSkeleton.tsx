/** The project page in outline: heading, actions, tabs and the first cards stand where the real ones will. */
export function BlueprintLoadingSkeleton() {
  return (
    <section className="blueprint-stage" aria-busy="true" aria-label="Loading project">
      <div className="blueprint-heading">
        <div className="blueprint-heading__title">
          <div className="skeleton h-8 w-56" />
        </div>
        <div className="project-summary">
          <div className="skeleton h-4 w-full mb-2" />
          <div className="skeleton h-4 w-2/3" />
        </div>
        <div className="blueprint-actions">
          <div className="skeleton h-10 w-36" />
          <div className="skeleton h-10 w-28" />
        </div>
      </div>
      <div className="flex gap-6 h-11 items-center mb-5 border-b border-default overflow-hidden">
        {["w-16", "w-10", "w-16", "w-20", "w-14", "w-20", "w-14"].map((width, index) => (
          <div key={index} className={`skeleton h-4 flex-shrink-0 ${width}`} />
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[0, 1].map((card) => (
          <div key={card} className="rounded-xl border border-default bg-surface-1 px-5 py-4 space-y-5">
            <div className="skeleton h-4 w-1/3" />
            {["w-3/4", "w-1/2", "w-2/3", "w-1/2"].map((width, index) => (
              <div key={index} className={`skeleton h-4 ${width}`} />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
