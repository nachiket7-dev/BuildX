import { useId, useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { rise, spring } from "../lib/motion";
import { Link, useSearchParams } from "react-router-dom";
import { useBlueprintList } from "../hooks/useBlueprints";
import { useAuth } from "../hooks/useAuth";
import { countLabel } from "../lib/utils";
import { PageHead } from "./PageHead";
import { ProjectGrid } from "./ProjectGrid";
import { Check, ChevronDown } from "./ui/icons";
import { Dropdown } from "./ui/Dropdown";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SegmentedControl } from "./ui/SegmentedControl";

const CATEGORIES = [
  { id: "All", label: "All" },
  { id: "Full-Stack", label: "Full-stack" },
  { id: "AI Agents", label: "AI agents" },
  { id: "Dashboards", label: "Dashboards" },
] as const;
type Category = (typeof CATEGORIES)[number]["id"];

const COMPLEXITIES = ["All", "Low", "Medium", "High"] as const;
type Complexity = (typeof COMPLEXITIES)[number];

export function classifyBlueprintCategory(item: {
  appName?: string;
  description?: string;
  idea?: string;
}): Exclude<Category, "All"> {
  const text =
    `${item?.appName || ""} ${item?.description || ""} ${item?.idea || ""}`.toLowerCase();

  if (
    /\b(ai|agent|agents|llm|gpt|assistant|bot|rag|cortex|neural|prompt|copilot|automation|ml|model)\b/i.test(
      text,
    )
  ) {
    return "AI Agents";
  }
  if (
    /\b(dashboard|dashboards|admin|analytics|metrics|monitoring|tracker|crm|portal|visualizer|booking|calendar|management)\b/i.test(
      text,
    )
  ) {
    return "Dashboards";
  }
  return "Full-Stack";
}

interface GalleryPageProps {
  defaultScope?: "mine" | "public";
}

export function GalleryPage({ defaultScope = "public" }: GalleryPageProps = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [complexity, setComplexity] = useState<Complexity>("All");
  const [category, setCategory] = useState<Category>("All");
  const categoryPillId = useId();
  const reducedMotion = useReducedMotion();

  const queryScope = searchParams.get("scope");
  const scope = queryScope === "mine" || queryScope === "public" ? queryScope : defaultScope;
  const needsSignIn = scope === "mine" && !user;
  const isFiltered = Boolean(searchQuery.trim()) || complexity !== "All" || category !== "All";
  // Nothing can be found in projects that are not here yet.
  const list = useBlueprintList(scope, { enabled: !needsSignIn, complete: isFiltered });
  const { items, hasMore } = list;

  const counts = useMemo(() => {
    const found: Record<Category, number> = { All: items.length, "Full-Stack": 0, "AI Agents": 0, Dashboards: 0 };
    for (const item of items) found[classifyBlueprintCategory(item)] += 1;
    return found;
  }, [items]);

  const shownItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return items.filter(
      (item) =>
        [item.appName, item.description || item.idea, item.id].some((text) => (text ?? "").toLowerCase().includes(query)) &&
        (complexity === "All" || (item.complexity || "Medium").toLowerCase() === complexity.toLowerCase()) &&
        (category === "All" || classifyBlueprintCategory(item) === category),
    );
  }, [items, searchQuery, complexity, category]);
  // A filter that would leave nothing is no help, except to see what is chosen now.
  const categories = CATEGORIES.filter(({ id }) => id === "All" || id === category || hasMore || counts[id] > 0);

  return (
    <motion.main id="main-content" tabIndex={-1} className="project-gallery" {...rise(reducedMotion)}>
      <PageHead
        title={scope === "mine" ? "My projects" : "Gallery"}
        description="Apps that people planned and built with BuildX: try them, and see how they are made."
      />
      <header className="gallery-heading">
        <h1>{scope === "mine" ? "My projects" : "Gallery"}</h1>
        <Link to="/create" className="ui-button ui-button--primary">
          New project
        </Link>
        <p>
          {scope === "mine"
            ? "Open a project to go on with its plan, or try the app as it is now."
            : "Apps that people planned and built here. Try one, or open it to see how it is made."}
        </p>
      </header>
      <div className="gallery-toolbar">
        <SegmentedControl
          ariaLabel="Whose projects"
          value={scope}
          onChange={(value) => setSearchParams({ scope: value })}
          options={[
            { value: "public", label: "Everyone’s" },
            { value: "mine", label: "Mine" },
          ]}
        />
        {!needsSignIn && (list.isPending || items.length > 0) && (
          <>
            <div className="gallery-search">
              <Input
                aria-label="Search projects"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search projects"
              />
            </div>
            <Dropdown
              align="right"
              items={COMPLEXITIES.map((value) => ({
                label: value,
                icon: complexity === value ? <Check size={16} /> : undefined,
                onClick: () => setComplexity(value),
              }))}
              trigger={
                <button type="button" className="gallery-complexity-trigger">
                  Complexity: {complexity.toLowerCase()}
                  <ChevronDown size={14} aria-hidden />
                </button>
              }
            />
            <div className="gallery-categories" role="group" aria-label="Project category">
              {categories.map(({ id, label }) => {
                const selected = category === id;
                return (
                  <button type="button" key={id} aria-pressed={selected} onClick={() => setCategory(id)}>
                    {selected && (
                      <motion.i
                        layoutId={`gallery-cat-${categoryPillId}`}
                        className="gallery-category-pill"
                        aria-hidden="true"
                        transition={spring(reducedMotion)}
                      />
                    )}
                    <span>{label}</span>
                    {!hasMore && <span className="gallery-category-count">{counts[id]}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
      {needsSignIn ? (
        <div className="gallery-empty">
          <h2>Sign in to see your projects</h2>
          <p>They are kept in your account, so you find them on every device.</p>
          <Link to="/login" state={{ from: "/gallery?scope=mine" }} className="ui-button ui-button--primary">
            Sign in
          </Link>
        </div>
      ) : (
        <>
          {/* Said aloud when a filter changes the list. */}
          <p className="sr-only" role="status">
            {isFiltered && !hasMore && countLabel(shownItems.length, "project")}
          </p>
          <ProjectGrid scope={scope} list={list} items={shownItems} linkTo={(id) => `/blueprint/${id}`} canTry>
            {isFiltered ? (
              <>
                <h2>No matching projects</h2>
                <p>Try another word, or show all projects again.</p>
                <Button
                  onClick={() => {
                    setSearchQuery("");
                    setCategory("All");
                    setComplexity("All");
                  }}
                >
                  Show all projects
                </Button>
              </>
            ) : (
              <>
                <h2>{scope === "mine" ? "You have no projects yet" : "No public projects yet"}</h2>
                <p>
                  {scope === "mine" ? (
                    <>
                      <Link to="/create">Describe an app</Link>, and its plan will be here.
                    </>
                  ) : (
                    "Make one of yours public, and it will be the first one here."
                  )}
                </p>
              </>
            )}
          </ProjectGrid>
        </>
      )}
    </motion.main>
  );
}
