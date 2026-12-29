import { Logo } from "./Logo";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Code2,
  Grid,
  LogOut,
  Menu,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
} from './ui/icons';
import { useAuth } from "../hooks/useAuth";
import { Button } from "./ui/Button";
import { Modal } from "./ui/Modal";
import { Dropdown } from "./ui/Dropdown";
interface HeaderProps {
  onToggleSidebar?: () => void;
  showSidebarToggle?: boolean;
  sidebarOpen?: boolean;
  onDeploy?: () => void;
  projectTitle?: string;
  onOpenCommandPalette?: () => void;
}
export function Header({
  onToggleSidebar,
  showSidebarToggle,
  sidebarOpen,
  onDeploy,
  projectTitle,
  onOpenCommandPalette,
}: HeaderProps) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const links = [
    { to: "/create", label: "Studio", Icon: Plus },
    { to: "/gallery", label: "Gallery", Icon: Grid },
    ...(user ? [{ to: "/agent", label: "Workspace", Icon: Code2 }] : []),
  ];
  const active = (to: string) =>
    to === "/agent" ? pathname.startsWith("/agent") : pathname === to;
  return (
    <>
      <header className="app-header">
        <div className="app-header-left">
          {showSidebarToggle && (
            <button
              className="ui-icon-button sidebar-toggle"
              onClick={onToggleSidebar}
              aria-label={
                sidebarOpen ? "Close projects sidebar" : "Open projects sidebar"
              }
              aria-expanded={sidebarOpen}
              type="button"
            >
              <span className="sidebar-toggle__icon" aria-hidden="true">
                <PanelLeft size={18} className="sidebar-toggle__open" />
                <PanelLeftClose size={18} className="sidebar-toggle__close" />
              </span>
            </button>
          )}
          <Link to="/" className="brand-lockup" aria-label="BuildX home">
            <Logo />
          </Link>
          {projectTitle && (
            <span className="app-header-context">
              <span className="app-header-context__title" title={projectTitle}>
                {projectTitle}
              </span>
              <span className="app-header-context__place">
                {pathname.startsWith("/agent/") ? "Workspace" : "Blueprint"}
              </span>
            </span>
          )}
        </div>
        <nav className="app-header-nav" aria-label="Main navigation">
          {links.map(({ to, label, Icon }) => (
            <Link
              key={to}
              to={to}
              aria-current={active(to) ? "page" : undefined}
            >
              <Icon size={14} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="app-header-actions">
          {onOpenCommandPalette && (
            <button
              type="button"
              className="app-header-search"
              onClick={onOpenCommandPalette}
              aria-label="Open command palette"
            >
              <Search size={13} aria-hidden />
              <span className="hidden sm:inline">Command</span>
              <kbd className="hidden sm:inline">⌘K</kbd>
            </button>
          )}
          {onDeploy && (
            <Button variant="secondary" onClick={onDeploy}>
              Export
            </Button>
          )}
          {user ? (
            <Dropdown
              header={
                <>
                  <strong>{user.name || "Signed in"}</strong>
                  {user.email && <span>{user.email}</span>}
                </>
              }
              trigger={
                <button type="button" className="ui-icon-button" aria-label="Account menu">
                  <span className="account-avatar">
                    {user.name?.charAt(0).toUpperCase() || "U"}
                  </span>
                </button>
              }
              items={[
                {
                  label: "Your account",
                  icon: <Settings size={14} />,
                  onClick: () => navigate("/account"),
                },
                {
                  label: "Sign out",
                  icon: <LogOut size={14} />,
                  onClick: logout,
                  danger: true,
                },
              ]}
            />
          ) : (
            <Link
              className="ui-button ui-button--secondary"
              to="/login"
              state={{ from: pathname + search }}
            >
              Sign in
            </Link>
          )}
          <button
            type="button"
            className="ui-icon-button app-mobile-toggle"
            onClick={(e) => {
              e.currentTarget.blur();
              setMenuOpen(true);
            }}
            aria-label="Open app navigation"
            aria-expanded={menuOpen}
          >
            <Menu size={20} />
          </button>
        </div>
      </header>
      <Modal
        isOpen={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Your workspace"
      >
        <nav className="mobile-nav-links" aria-label="Mobile app navigation">
          {links.map(({ to, label }) => (
            <Link
              key={to}
              to={to}
              aria-current={active(to) ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
            >
              {label}
            </Link>
          ))}
        </nav>
      </Modal>
    </>
  );
}
