import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowDown, ArrowUpRight } from "../ui/icons";
import { Link } from "react-router-dom";
import { ProductDemo } from "./ProductDemo";
import type { DemoArtifact } from "./BlueprintArtifact";
import { DesktopDownload } from "../DesktopDownload";

const HERO_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const OUTPUT_SHORTCUTS: { label: string; view: DemoArtifact }[] = [
  { label: "Database schemas", view: "schema" },
  { label: "API architecture", view: "api" },
  { label: "Editable code", view: "code" },
  { label: "App previews", view: "ui" },
];

export function LandingHero({ ready = true }: { ready?: boolean }) {
  const reducedMotion = useReducedMotion();
  const [requestedArtifact, setRequestedArtifact] = useState<{
    view: DemoArtifact;
    nonce: number;
  }>();
  const enter = (delay: number) =>
    reducedMotion
      ? {}
      : {
          initial: { opacity: 0, y: 12 },
          animate: ready ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 },
          transition: { duration: 0.44, delay, ease: HERO_EASE },
        };

  function jumpToArtifact(view: DemoArtifact) {
    setRequestedArtifact((prev) => ({ view, nonce: (prev?.nonce ?? 0) + 1 }));
    document
      .getElementById("product-demo")
      ?.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "nearest",
      });
  }

  return (
    <section className="landing-hero" id="product">
      <div className="landing-hero__aurora" aria-hidden="true" />
      <div className="landing-container">
        <div className="landing-hero-copy">
          <motion.div {...enter(0.02)}>
            <p className="eyebrow">
              <span className="eyebrow-line" /> YOUR IDEA. EVERY LAYER.
              CONNECTED.
            </p>
            <h1>
              Think it through.
              <br />
              <span>Build it out.</span>
            </h1>
          </motion.div>
          <motion.div className="landing-hero-aside" {...enter(0.1)}>
            <p>
              Watch your idea become a connected blueprint. Our architect and
              coding agent maps the data model, APIs, screens, and starter
              code—ready for you to review and refine.
            </p>
            <div className="landing-hero-actions">
              <Link
                to="/create"
                className="ui-button ui-button--primary ui-button--lg"
              >
                Launch Studio <ArrowUpRight size={18} />
              </Link>
              <a href="#product-demo" className="landing-text-link">
                Watch it take shape <ArrowDown size={15} />
              </a>
              <DesktopDownload />
            </div>
          </motion.div>
        </div>
        <motion.div id="product-demo" {...enter(0.18)}>
          <ProductDemo ready={ready} requestedArtifact={requestedArtifact} />
        </motion.div>
        <div className="landing-output-rail">
          <span>ONE CONNECTED WORKFLOW</span>
          {OUTPUT_SHORTCUTS.map((item, idx) => (
            <span key={item.view} className="landing-output-rail__item">
              {idx > 0 && <i aria-hidden="true" />}
              <button
                type="button"
                className="landing-output-rail__chip"
                onClick={() => jumpToArtifact(item.view)}
              >
                {item.label}
              </button>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
