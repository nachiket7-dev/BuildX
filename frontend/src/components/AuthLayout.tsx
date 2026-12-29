import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Link } from "react-router-dom";
import { rise, timed } from "../lib/motion";
import { Constellation } from "./constellation/Constellation";
import { Logo } from "./Logo";
import { PageHead } from "./PageHead";
import { ArrowLeft } from "./ui/icons";

interface AuthLayoutProps {
  /** For the browser tab. */
  title: string;
  heading: string;
  about?: ReactNode;
  back?: { to: string; label: string };
  children?: ReactNode;
}

/** The frame of all pages that lead into an account. */
export function AuthLayout({ title, heading, about, back = { to: "/", label: "Back to BuildX" }, children }: AuthLayoutProps) {
  const reducedMotion = useReducedMotion();
  return (
    <motion.main
      className="auth-page"
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={timed(reducedMotion)}
    >
      <PageHead title={`${title} | BuildX`} description="Sign in to your BuildX workspace." />
      <aside className="auth-story page-grid">
        <Constellation seed="buildx-auth" size={480} static className="auth-constellation" />
        <Link className="brand-lockup" to="/" aria-label="BuildX home">
          <Logo />
        </Link>
        <div>
          <h2>
            A little thought.
            <br />A lot of possibility.
          </h2>
          <p>
            Go from the first idea to a blueprint you understand and code you
            can make your own.
          </p>
          <ol className="auth-steps">
            <li>Describe your idea</li>
            <li>Explore the blueprint</li>
            <li>Build in your workspace</li>
          </ol>
        </div>
        <span>Made for the way ideas take shape.</span>
      </aside>
      <section className="auth-form-region page-grid">
        <Link className="brand-lockup auth-mobile-brand" to="/" aria-label="BuildX home">
          <Logo size="sm" />
        </Link>
        <Link className="landing-text-link" to={back.to}>
          <ArrowLeft size={14} />
          {back.label}
        </Link>
        <motion.div className="auth-form-card" {...rise(reducedMotion)}>
          <h1>{heading}</h1>
          {about && <p>{about}</p>}
          {children}
        </motion.div>
      </section>
    </motion.main>
  );
}
