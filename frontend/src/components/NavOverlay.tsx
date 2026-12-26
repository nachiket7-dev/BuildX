import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Drawer } from "vaul";
import { useReducedMotion } from "framer-motion";
import { ArrowUpRight, Download, X } from "./ui/icons";
import { DesktopDownloadModal } from "./DesktopDownloadModal";
import { Button } from "./ui/Button";
import { isDesktopApp } from "../lib/platform";

export function NavOverlay({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const { pathname } = useLocation();
  const isHome = pathname === "/";
  const reducedMotion = useReducedMotion();
  const [downloadOpen, setDownloadOpen] = useState(false);

  function handleHashNav(hashId: string) {
    onClose();
    if (isHome) {
      window.requestAnimationFrame(() => {
        document
          .getElementById(hashId)
          ?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
      });
    }
  }

  return (
    <>
      <Drawer.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <Drawer.Portal>
          <Drawer.Overlay className="bx-vaul-overlay" />
          <Drawer.Content
            className="bx-vaul-drawer bx-vaul-drawer--nav"
            aria-describedby={undefined}
          >
            <div className="bx-vaul-handle" aria-hidden="true" />
            <div className="bx-vaul-header">
              <Drawer.Title className="bx-vaul-title">Explore BuildX</Drawer.Title>
              <Drawer.Close asChild>
                <button
                  type="button"
                  className="ui-icon-button"
                  aria-label="Close navigation"
                >
                  <X size={18} />
                </button>
              </Drawer.Close>
            </div>
            <div className="bx-vaul-body">
              <nav className="mobile-nav-links" aria-label="Mobile navigation">
                {isHome ? (
                  <>
                    <a href="#features" onClick={() => handleHashNav("features")}>
                      Product <ArrowUpRight size={18} />
                    </a>
                    <a href="#how-it-works" onClick={() => handleHashNav("how-it-works")}>
                      How it works <ArrowUpRight size={18} />
                    </a>
                  </>
                ) : (
                  <>
                    <Link to="/#features" onClick={onClose}>
                      Product <ArrowUpRight size={18} />
                    </Link>
                    <Link to="/#how-it-works" onClick={onClose}>
                      How it works <ArrowUpRight size={18} />
                    </Link>
                  </>
                )}
                <Link to="/gallery" onClick={onClose}>
                  Gallery <ArrowUpRight size={18} />
                </Link>
                <Link to="/create" onClick={onClose}>
                  Launch Studio <ArrowUpRight size={18} />
                </Link>
                <Link to="/login" onClick={onClose}>
                  Sign in <ArrowUpRight size={18} />
                </Link>
                <a
                  href="https://github.com/nachiket7-dev/BuildX#readme"
                  target="_blank"
                  rel="noreferrer"
                  onClick={onClose}
                >
                  Documentation <ArrowUpRight size={18} />
                </a>
                {!isDesktopApp() && (
                  <div className="pt-3 mt-2 border-t border-default">
                    <Button
                      icon={<Download size={15} />}
                      onClick={() => {
                        onClose();
                        setDownloadOpen(true);
                      }}
                    >
                      Download Desktop
                    </Button>
                  </div>
                )}
              </nav>
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
      <DesktopDownloadModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
    </>
  );
}
