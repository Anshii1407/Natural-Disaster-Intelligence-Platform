import React, { useEffect, useRef } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShieldAlert,
  Shield,
  User,
  LogIn,
  UserPlus,
  LogOut,
  X,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import { CITIZEN_NAV_ITEMS, GOVERNMENT_NAV_ITEMS } from './navItems';

function SidebarContent({
  isAdmin,
  user,
  isAuthenticated,
  isLoading,
  logout,
  onNavigate,
  showCloseButton = false,
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const navItems = isAdmin ? GOVERNMENT_NAV_ITEMS : CITIZEN_NAV_ITEMS;
  const panelTitle = isAdmin ? 'N-DIP Government Panel' : 'N-DIP Citizen Panel';
  const panelSubtitle = isAdmin ? 'Authority Operations Console' : 'Public Safety & Alerts';
  const homePath = isAdmin ? '/dashboard' : '/citizen/home';

  return (
    <div className="flex flex-col h-full bg-navy-surface border-r border-navy-border text-cool-white">
      {/* Brand Header */}
      <div className="px-4 py-4 border-b border-navy-border flex items-center justify-between gap-2">
        <Link
          to={homePath}
          onClick={onNavigate}
          className="flex items-center gap-3 min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric"
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
              isAdmin
                ? 'bg-amber-accent/15 border-amber-accent/35 text-amber-accent'
                : 'bg-electric/15 border-electric/35 text-electric'
            }`}
          >
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-cool-white truncate leading-tight">
              {panelTitle}
            </div>
            <div className="text-[11px] text-cool-muted truncate mt-0.5">{panelSubtitle}</div>
          </div>
        </Link>

        {showCloseButton && (
          <button
            type="button"
            autoFocus
            onClick={onNavigate}
            aria-label="Close navigation menu"
            className="p-2 rounded-lg text-cool-muted hover:text-cool-white hover:bg-navy-elevated border border-navy-border"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Six-Module Navigation */}
      <nav aria-label={panelTitle} className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
        <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-cool-faint">
          {isAdmin ? 'Government Modules' : 'Citizen Modules'}
        </div>

        {navItems.map((item) => {
          const Icon = item.icon;
          const isMatched = item.matchPaths.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`));

          return (
            <NavLink
              key={item.path}
              to={item.path}
              onClick={onNavigate}
              aria-current={isMatched ? 'page' : undefined}
              className={() => {
                if (item.isEmergency) {
                  return `relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all border ${
                    isMatched
                      ? 'bg-rose-600/25 text-white border-rose-500/55 shadow-sm ring-1 ring-rose-500/30'
                      : 'text-rose-300/90 hover:text-rose-100 hover:bg-rose-500/10 border-transparent'
                  }`;
                }
                return `relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all border ${
                  isMatched
                    ? 'bg-electric/20 text-white border-electric/45 shadow-sm ring-1 ring-electric/25'
                    : 'text-cool-muted hover:text-cool-white hover:bg-navy-elevated/80 border-transparent'
                }`;
              }}
            >
              {isMatched && (
                <span
                  aria-hidden="true"
                  className={`w-1 h-5 rounded-full shrink-0 ${
                    item.isEmergency ? 'bg-rose-400' : 'bg-electric'
                  }`}
                />
              )}
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  isMatched
                    ? item.isEmergency
                      ? 'text-rose-300'
                      : 'text-electric'
                    : ''
                }`}
                aria-hidden="true"
              />
              <span className="truncate">{item.name}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Account Footer */}
      <div className="p-3 border-t border-navy-border space-y-2.5 bg-navy-base/40">
        {isLoading ? (
          <div className="h-12 rounded-xl bg-navy-elevated animate-pulse" />
        ) : isAuthenticated && user ? (
          <>
            <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-navy-elevated/70 border border-navy-border">
              <div className="w-8 h-8 rounded-lg bg-electric/15 border border-electric/30 flex items-center justify-center shrink-0">
                {user.role === 'ADMIN' ? (
                  <Shield className="w-4 h-4 text-amber-accent" aria-hidden="true" />
                ) : (
                  <User className="w-4 h-4 text-electric" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-cool-white truncate">{user.name}</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <StatusBadge
                    variant={user.role === 'ADMIN' ? 'moderate' : 'info'}
                    showDot={false}
                    className="text-[10px] px-1.5 py-0"
                  >
                    {user.role === 'ADMIN' ? 'Official' : 'Citizen'}
                  </StatusBadge>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                logout();
                onNavigate?.();
                navigate('/login', { replace: true });
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-cool-muted hover:text-rose-300 hover:bg-rose-500/10 border border-navy-border hover:border-rose-500/30 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </>
        ) : (
          <div className="space-y-2">
            <p className="text-[11px] text-cool-muted px-1">
              Sign in as Citizen or Government Official to manage reports &amp; alerts.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/login"
                onClick={onNavigate}
                className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium text-cool-white bg-navy-elevated hover:bg-navy-surface border border-navy-border transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
              <Link
                to="/register"
                onClick={onNavigate}
                className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-white bg-electric hover:bg-electric-hover transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Register</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Sidebar({
  isAdmin,
  user,
  isAuthenticated,
  isLoading,
  logout,
  isMobileOpen,
  onCloseMobile,
}) {
  const drawerRef = useRef(null);

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;

    if (isMobileOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isMobileOpen && dialog.open) {
      dialog.close();
    }
  }, [isMobileOpen]);

  useEffect(() => {
    const dialog = drawerRef.current;
    if (!dialog) return;

    const handleCancel = (e) => {
      e.preventDefault();
      onCloseMobile?.();
    };
    const handleBackdropClick = (e) => {
      if (e.target === dialog) {
        onCloseMobile?.();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('click', handleBackdropClick);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('click', handleBackdropClick);
    };
  }, [onCloseMobile]);

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        <SidebarContent
          isAdmin={isAdmin}
          user={user}
          isAuthenticated={isAuthenticated}
          isLoading={isLoading}
          logout={logout}
        />
      </aside>

      {/* Mobile / Tablet Modal Navigation Drawer */}
      <dialog
        ref={drawerRef}
        id="mobile-nav-drawer"
        aria-label={isAdmin ? 'N-DIP Government Panel Navigation' : 'N-DIP Citizen Panel Navigation'}
        closedby="any"
        className="m-0 h-dvh max-h-none w-[min(18rem,82vw)] max-w-none bg-transparent p-0 border-0"
      >
        <div className="h-full w-full">
          <SidebarContent
            isAdmin={isAdmin}
            user={user}
            isAuthenticated={isAuthenticated}
            isLoading={isLoading}
            logout={logout}
            onNavigate={onCloseMobile}
            showCloseButton
          />
        </div>
      </dialog>
    </>
  );
}
