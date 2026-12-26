import { Logo } from "./Logo";
import { lazy, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Menu } from './ui/icons';
import { DesktopDownload } from "./DesktopDownload";
import { MountOnOpen } from "./ui/MountOnOpen";

// Only small screens have this menu, so only they fetch its drawer.
const loadNavOverlay = () => import("./NavOverlay");
const NavOverlay = lazy(() => loadNavOverlay().then((m) => ({ default: m.NavOverlay })));
const preloadNavOverlay = () => void loadNavOverlay().catch(() => {});

export function MarketingHeader() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!window.matchMedia("(max-width: 1023px)").matches) return;
    const timer = window.setTimeout(preloadNavOverlay, 1500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <>
      <header className="marketing-header">
        <div className="landing-container marketing-header-inner">
          <Link className="brand-lockup" to="/" aria-label="BuildX home">
            <Logo />
          </Link>
          <nav className="marketing-nav" aria-label="Main navigation">
            <a href="#features">Product</a>
            <a href="#how-it-works">How it works</a>
            <Link to="/gallery">Gallery</Link>
            <a
              href="https://github.com/nachiket7-dev/BuildX#readme"
              target="_blank"
              rel="noreferrer"
            >
              Docs <ArrowUpRight size={12} />
            </a>
          </nav>
          <div className="marketing-header-actions">
            <div className="hidden md:inline-flex"><DesktopDownload /></div>
            <Link className="hidden md:inline-flex ui-button ui-button--ghost" to="/login">
              Sign in
            </Link>
            <Link to="/create" className="ui-button ui-button--primary">
              Launch Studio <ArrowUpRight size={15} />
            </Link>
            <button
              type="button"
              className="ui-icon-button marketing-menu-toggle"
              onPointerDown={preloadNavOverlay}
              onClick={(e) => {
                e.currentTarget.blur();
                setOpen(true);
              }}
              aria-label="Open navigation"
              aria-expanded={open}
            >
              <Menu size={20} />
            </button>
          </div>
        </div>
      </header>
      <MountOnOpen open={open}>
        <NavOverlay isOpen={open} onClose={() => setOpen(false)} />
      </MountOnOpen>
    </>
  );
}
