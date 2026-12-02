import { Logo } from "./Logo";
import { Link } from "react-router-dom";
import { ArrowUpRight, Github } from "./ui/icons";

export function Footer() {
  return (
    <footer className="landing-footer">
      <div className="landing-container">
        <div className="footer-cta">
          <p className="eyebrow">FROM YOUR FIRST IDEA TO YOUR NEXT BUILD</p>
          <h2>
            Your next idea.
            <br />
            <span>A blueprint to build on.</span>
          </h2>
          <Link
            to="/create"
            className="ui-button ui-button--primary ui-button--lg"
          >
            Launch Studio <ArrowUpRight size={18} />
          </Link>
        </div>
        <div className="footer-bottom">
          <div className="footer-brand">
            <Link to="/" className="brand-lockup" aria-label="BuildX home">
              <Logo />
            </Link>
            <p>
              From initial product intent to relational schema, APIs, interactive
              wireframes, and live code in Cortex IDE.
            </p>
            <span>© {new Date().getFullYear()} BuildX</span>
          </div>
          <div className="footer-columns">
            <div>
              <strong>Platform</strong>
              <nav aria-label="Footer platform navigation">
                <a href="#features">Product capabilities</a>
                <a href="#how-it-works">Workflow</a>
                <Link to="/gallery">Community Gallery</Link>
              </nav>
            </div>
            <div>
              <strong>Build</strong>
              <nav aria-label="Footer studio navigation">
                <Link to="/create">Architecture Studio</Link>
                <Link to="/agent">Cortex Workspace</Link>
                <Link to="/login">Sign in</Link>
              </nav>
            </div>
            <div>
              <strong>Resources</strong>
              <nav aria-label="Footer resources navigation">
                <a
                  href="https://github.com/nachiket7-dev/BuildX#readme"
                  target="_blank"
                  rel="noreferrer"
                >
                  Documentation <ArrowUpRight size={12} />
                </a>
                <a
                  href="https://github.com/nachiket7-dev/BuildX"
                  target="_blank"
                  rel="noreferrer"
                >
                  <Github size={14} /> GitHub
                </a>
              </nav>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
