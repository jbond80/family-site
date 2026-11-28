import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function Header() {
  const { user, isAdmin, siteSettings, demoSwitchEnabled, demoAccounts, logout, demoSwitch } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  // Expose header height so sticky gallery bars can dock right beneath it.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const apply = () => document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [menuOpen]);

  const domain = siteSettings?.primary_domain || 'bondfamilyarkansas.com';
  const familyName = (siteSettings?.family_name || 'The Bond Family').toUpperCase();

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `micro-label transition-colors ${isActive ? 'text-[#171717]' : 'text-[#737373] hover:text-[#171717]'}`;

  const handleLogout = async () => {
    setMenuOpen(false);
    try {
      await logout();
      navigate('/');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const handleSwitch = async (id: number) => {
    try {
      await demoSwitch(id);
      const account = demoAccounts.find((a) => a.id === id);
      showToast(`Previewing as ${account?.display_name ?? 'member'}`, 'info');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  return (
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-[#E8E8E6] bg-white/95 backdrop-blur">
      {demoSwitchEnabled && demoAccounts.length > 0 && (
        <div className="border-b border-[#E8E8E6] bg-[#FAFAFA]">
          <div className="no-scrollbar mx-auto flex max-w-7xl items-center gap-3 overflow-x-auto px-5 py-1.5 sm:px-8">
            <span className="micro-label shrink-0 text-[10px] text-[#737373]">Local preview</span>
            {demoAccounts.map((a) => {
              const active = user?.id === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => handleSwitch(a.id)}
                  className={`shrink-0 border px-2.5 py-0.5 text-[11px] transition-colors ${
                    active
                      ? 'border-[#171717] bg-[#171717] text-white'
                      : 'border-[#E8E8E6] bg-white text-[#525252] hover:border-[#171717]'
                  }`}
                  title={`${a.role}${a.circle ? ` · ${a.circle}` : ''}`}
                >
                  {a.display_name}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-5 sm:px-8">
        <Link to="/" className="group flex flex-col leading-none">
          <span className="font-display text-[19px] tracking-[0.28em] text-[#171717]">{familyName}</span>
          <span className="mt-1 text-[10px] tracking-[0.18em] text-[#737373]">{domain}</span>
        </Link>

        <nav className="flex items-center gap-5 sm:gap-8">
          <NavLink to="/" end className={navClass}>
            Galleries
          </NavLink>
          {isAdmin && (
            <NavLink to="/studio" className={navClass}>
              <span className="hidden sm:inline">Amber&apos;s </span>Studio
            </NavLink>
          )}
          {user ? (
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((o) => !o)}
                className="micro-label flex items-center gap-1.5 text-[#171717]"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
              >
                <span className="max-w-[9rem] truncate">{user.display_name.split(' ')[0]}</span>
                <ChevronDown className="h-3 w-3" />
              </button>
              {menuOpen && (
                <div role="menu" className="absolute right-0 top-full mt-3 w-56 border border-[#E8E8E6] bg-white py-2">
                  <div className="border-b border-[#E8E8E6] px-4 pb-2.5 pt-1">
                    <p className="text-[13px] text-[#171717]">{user.display_name}</p>
                    <p className="truncate text-[12px] text-[#737373]">{user.email}</p>
                  </div>
                  <button
                    role="menuitem"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] text-[#525252] hover:bg-[#FAFAFA] hover:text-[#171717]"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <NavLink to="/login" className={navClass}>
              Sign In
            </NavLink>
          )}
        </nav>
      </div>
    </header>
  );
}
