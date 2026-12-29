import { AccountLink } from "./AccountLink";
import { Logo } from "./Logo";
import { Link } from "react-router-dom";
import { ArrowUpRight, Github } from "./ui/icons";

export function Footer() {
  return (
    <footer className="landing-footer">
      <div className="landing-container">
        <div className="footer-cta">
          <h2>
            Your next idea.
            <br />
            <span>A blueprint to build on.</span>
          </h2>
          <Link
            to="/create"
            className="ui-button ui-button--primary ui-button--lg"
          >
            Launch Studio
          </Link>
        </div>
        <div className="footer-bottom">
          <div className="footer-brand">
            <Link to="/" className="brand-lockup" aria-label="BuildX home">
              <Logo />
            </Link>
            <p>
              From an idea to a plan, a database, an API and a working app.
            </p>
            <span>© {new Date().getFullYear()} BuildX</span>
          </div>
          <div className="footer-columns">
            <div>
              <strong>Platform</strong>
              <nav aria-label="Footer platform navigation">
                <a href="#features">Product capabilities</a>
                <a href="#how-it-works">Workflow</a>
                <Link to="/gallery">Gallery</Link>
              </nav>
            </div>
            <div>
              <strong>Build</strong>
              <nav aria-label="Footer studio navigation">
                <Link to="/create">Studio</Link>
                <Link to="/agent">Workspace</Link>
                <AccountLink />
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
                <Link to="/privacy">Privacy</Link>
              </nav>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
