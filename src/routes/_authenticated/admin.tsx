import React, { useState, useEffect, useRef } from "react";
import {
  createFileRoute,
  Outlet,
  redirect,
  Link,
  useRouter,
  useRouterState,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { configRepo, hydrateRepos, segarkanDataStaf, useDataPanel, useLoadFailed } from "@/lib/cbt/repos";
import { GagalMuat } from "@/components/cbt/MuatData";
import { useAuthStore } from "@/lib/cbt/auth-store";
import { type AppConfig, type NavKey, type Role } from "@/lib/cbt/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  BookOpen,
  FileText,
  BarChart3,
  Settings,
  LogOut,
  Trophy,
  Wrench,
  FolderOpen,
  PenLine,
  Activity,
  Landmark,
  Sun,
  Moon,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  BookOpenCheck,
  ChevronDown,
  ScrollText,
  ClipboardList,
  FileSpreadsheet,
  Target,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ADMIN_ROUTE_RULES = {
  root: { key: "dashboard", adminOnly: false, paths: ["/admin"] },
  users: { key: "users", adminOnly: true, paths: ["/admin/users"] },
  akademik: { key: "akademik", adminOnly: true, paths: ["/admin/akademik"] },
  peserta: { key: "peserta", adminOnly: false, paths: ["/admin/peserta"] },
  modul: { key: "modul", adminOnly: false, paths: ["/admin/modul", "/admin/topik"] },
  files: { key: "files", adminOnly: false, paths: ["/admin/files"] },
  ujian: { key: "ujian", adminOnly: false, paths: ["/admin/ujian"] },
  hasil: { key: "hasil", adminOnly: false, paths: ["/admin/analitik"] },
  evaluasi: { key: "evaluasi", adminOnly: false, paths: ["/admin/evaluasi"] },
  laporan: { key: "laporan", adminOnly: false, paths: ["/admin/analitik/rekap", "/admin/analitik/analisis"] },
  leaderboard: { key: "leaderboard", adminOnly: false, paths: ["/admin/leaderboard"] },
  pengaturan: { key: "pengaturan", adminOnly: true, paths: ["/admin/pengaturan"] },
  tools: { key: "tools", adminOnly: true, paths: ["/admin/tools"] },
  panduan: { key: "panduan", adminOnly: false, paths: ["/admin/panduan"] },
  audit: { key: "audit", adminOnly: true, paths: ["/admin/audit"] },
} satisfies Record<string, { key: NavKey; adminOnly: boolean; paths: string[] }>;

type AdminRouteRule = (typeof ADMIN_ROUTE_RULES)[keyof typeof ADMIN_ROUTE_RULES];
type RouteUser = { role: Role };

type NavItem = {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean | "true" | "false" }>;
  exact?: boolean;
};

type NavGroup = {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean | "true" | "false" }>;
  items: NavItem[];
};

const dashboardNavItem: NavItem = {
  to: "/admin",
  label: "Dashboard",
  icon: LayoutDashboard,
  exact: true,
};

const navGroups: NavGroup[] = [
  {
    id: "akademik-pengguna",
    label: "Akademik & Pengguna",
    icon: Landmark,
    items: [
      { to: "/admin/akademik", label: "Struktur Akademik", icon: Landmark },
      { to: "/admin/akademik/kelas-mata-kuliah", label: "Kelas Mata Kuliah", icon: GraduationCap },
      { to: "/admin/users", label: "Pengelola Sistem", icon: Users },
      { to: "/admin/peserta", label: "Mahasiswa / Peserta", icon: GraduationCap },
    ],
  },
  {
    id: "bank-soal-berkas",
    label: "Bank Soal & Berkas",
    icon: BookOpen,
    items: [
      { to: "/admin/modul", label: "Bank Soal", icon: BookOpen },
      { to: "/admin/files", label: "File Manager", icon: FolderOpen },
    ],
  },
  {
    id: "ujian-pelaksanaan",
    label: "Ujian & Pelaksanaan",
    icon: FileText,
    items: [
      { to: "/admin/ujian", label: "Paket Ujian", icon: FileText },
      { to: "/admin/peserta/online", label: "Pantau Ujian Live", icon: Activity },
    ],
  },
  {
    id: "hasil-pelaporan",
    label: "Hasil & Pelaporan",
    icon: BarChart3,
    items: [
      { to: "/admin/analitik", label: "Hasil Ujian", icon: ClipboardList },
      { to: "/admin/analitik/rekap", label: "Rekap Nilai", icon: FileSpreadsheet },
      { to: "/admin/analitik/analisis", label: "Analisis Butir Soal", icon: Target },
      { to: "/admin/evaluasi", label: "Evaluasi Essay", icon: PenLine },
      { to: "/admin/leaderboard", label: "Leaderboard", icon: Trophy },
    ],
  },
  {
    id: "sistem-bantuan",
    label: "Sistem & Bantuan",
    icon: Settings,
    items: [
      { to: "/admin/pengaturan", label: "Pengaturan", icon: Settings },
      { to: "/admin/tools", label: "Backup & Tools", icon: Wrench },
      { to: "/admin/audit", label: "Audit Trail", icon: ScrollText },
      { to: "/admin/panduan", label: "Panduan", icon: BookOpenCheck },
    ],
  },
];

const navItems: NavItem[] = [dashboardNavItem, ...navGroups.flatMap((group) => group.items)];

function normalizedAdminPath(pathname: string) {
  if (pathname === "/admin") return pathname;
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

function resolveAdminRouteRule(pathname: string): AdminRouteRule | null {
  const normalized = normalizedAdminPath(pathname);
  const rules = Object.values(ADMIN_ROUTE_RULES).flatMap((rule) =>
    rule.paths.map((path) => ({ path, rule })),
  );
  const match = rules
    .filter(({ path }) => normalized === path || normalized.startsWith(`${path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return match?.rule ?? null;
}

function operatorAccessKeys(cfg: AppConfig, role: Role) {
  return new Set((cfg.roleAccess[role] ?? []) as NavKey[]);
}

export function canAccessAdminPath(user: RouteUser, pathname: string, cfg: AppConfig) {
  if (user.role === "super_admin") return true;
  if (user.role === "mahasiswa") return false;
  const rule = resolveAdminRouteRule(pathname);
  if (!rule) return false;
  if (rule.adminOnly) return false;
  return operatorAccessKeys(cfg, user.role).has(rule.key);
}

/** Kosong bila semua menu untuk peran itu dimatikan. */
function firstAllowedAdminPath(user: RouteUser, cfg: AppConfig) {
  if (user.role === "super_admin") return "/admin";
  const firstVisible = navItems.find((item) => canAccessAdminPath(user, item.to, cfg));
  return firstVisible?.to;
}

function isNavItemActive(item: NavItem, pathname: string) {
  const normalized = normalizedAdminPath(pathname);
  if (item.exact) return normalized === item.to;

  let matches = normalized === item.to || normalized.startsWith(`${item.to}/`);
  if (!matches) {
    const routeRule = resolveAdminRouteRule(pathname);
    const itemRule = resolveAdminRouteRule(item.to);
    matches = !!(
      routeRule &&
      itemRule &&
      routeRule.key === itemRule.key &&
      item.to === routeRule.paths[0]
    );
  }

  if (!matches) return false;

  const hasMoreSpecificItem = navItems.some(
    (other) =>
      other.to !== item.to &&
      other.to.length > item.to.length &&
      (normalized === other.to || normalized.startsWith(`${other.to}/`)),
  );

  return !hasMoreSpecificItem;
}

function activeGroupId(pathname: string, groups: NavGroup[]) {
  return groups.find((group) => group.items.some((item) => isNavItemActive(item, pathname)))?.id;
}

function SidebarLink({ item, isActive, sidebarCollapsed }: { item: NavItem; isActive: boolean; sidebarCollapsed: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to as never}
      activeOptions={{ exact: true, includeSearch: false }}
      aria-current={isActive ? "page" : undefined}
      title={sidebarCollapsed ? item.label : undefined}
      className={cn(
        "flex items-center gap-3 rounded-md border-l-2 px-3 py-2.5 text-ui font-semibold transition-colors",
        sidebarCollapsed && "lg:justify-center lg:px-0",
        isActive
          ? "border-transparent bg-accent text-foreground"
          : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon strokeWidth={2.25} className={cn("h-6 w-6 shrink-0", isActive && "text-foreground")} />
      <span className={cn("leading-snug", sidebarCollapsed && "lg:sr-only")}>{item.label}</span>
    </Link>
  );
}

let halamanTerakhir: string | undefined;

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async ({ context, location }) => {
    const user = (context as { user: RouteUser }).user;
    if (user.role === "mahasiswa") throw redirect({ to: "/peserta" });

    // Hanya saat pindah halaman: layar pantau menjalankan ulang beforeLoad tiap 15 detik. Halaman tidak
    // menunggu server yang lambat; datanya menyusul lewat useDataPanel.
    if (halamanTerakhir !== undefined && halamanTerakhir !== location.pathname) {
      await Promise.race([segarkanDataStaf(), new Promise((lanjut) => setTimeout(lanjut, 3_000))]);
    }
    halamanTerakhir = location.pathname;

    // Kegagalan diteruskan ke AdminLoadError: panel tanpa data terlihat seperti datanya hilang.
    await hydrateRepos();

    const cfg = configRepo.get();
    const tujuan = firstAllowedAdminPath(user, cfg);
    // Tanpa tujuan, AdminLayout menampilkan keterangannya; dialihkan ke /login hanya akan kembali ke sini.
    if (tujuan && !canAccessAdminPath(user, location.pathname, cfg)) {
      throw redirect({ to: tujuan });
    }
  },
  component: AdminLayout,
  errorComponent: AdminLoadError,
});

function AdminLoadError({ error }: ErrorComponentProps) {
  const router = useRouter();
  const sibuk = useRouterState({ select: (s) => s.isLoading });
  const loadFailed = useLoadFailed();
  // Hanya keadaan saat galat muncul: nilainya berubah begitu "Coba lagi" berhasil.
  const [gagalMuat] = useState(loadFailed);
  useEffect(() => console.error(error), [error]);
  // Galat lain di halaman panel tetap ditangani halaman galat umum.
  if (!gagalMuat) throw error;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <GagalMuat
        pesan="Panel tidak dapat ditampilkan karena datanya gagal dimuat dari server. Data yang tersimpan tidak berubah."
        sibuk={sibuk}
        onUlangi={() => void router.invalidate()}
      />
    </main>
  );
}

function AdminLayout() {
  const { user } = Route.useRouteContext();
  const logout = useAuthStore((s) => s.logout);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const loadFailed = useLoadFailed();
  const router = useRouter();
  useDataPanel();
  const cfg = configRepo.get();
  const appName = cfg.appName;

  const [theme, setTheme] = useState("light");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [menyegarkan, setMenyegarkan] = useState(false);
  const visibleNavGroups = React.useMemo(
    () =>
      navGroups
        .map((group) => ({
          ...group,
          items: group.items.filter((item) => canAccessAdminPath(user, item.to, cfg)),
        }))
        .filter((group) => group.items.length > 0),
    [user, cfg],
  );
  const activeGroup = visibleNavGroups.find((group) =>
    group.items.some((item) => isNavItemActive(item, pathname)),
  );
  const activeNavItem = activeGroup?.items.find((item) => isNavItemActive(item, pathname))
    ?? (isNavItemActive(dashboardNavItem, pathname) ? dashboardNavItem : undefined);
  const HeaderIcon = activeNavItem?.icon ?? dashboardNavItem.icon;
  const userInitials = user.namaLengkap
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "A";
  const [openGroupId, setOpenGroupId] = useState<string | undefined>(() =>
    activeGroupId(pathname, visibleNavGroups),
  );

  useEffect(() => {
    const stored = localStorage.getItem("theme");
    if (stored === "dark" || stored === "light") {
      setTheme(stored);
      if (stored === "dark") document.documentElement.classList.add("dark");
      else document.documentElement.classList.remove("dark");
    } else {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      setTheme(prefersDark ? "dark" : "light");
      if (prefersDark) document.documentElement.classList.add("dark");
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    localStorage.setItem("theme", next);
    if (next === "dark") document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  };

  // Halaman yang lama ditinggal terbuka diperbarui saat staf kembali melihatnya.
  useEffect(() => {
    const kembali = () => {
      if (document.visibilityState === "visible") void segarkanDataStaf();
    };
    window.addEventListener("focus", kembali);
    document.addEventListener("visibilitychange", kembali);
    return () => {
      window.removeEventListener("focus", kembali);
      document.removeEventListener("visibilitychange", kembali);
    };
  }, []);

  async function perbaruiData() {
    setMenyegarkan(true);
    try {
      await segarkanDataStaf(true);
      // Untuk halaman yang mengambil datanya sendiri, misalnya daftar pengguna.
      await router.invalidate();
    } finally {
      setMenyegarkan(false);
    }
  }

  useEffect(() => {
    setOpenGroupId(activeGroupId(pathname, visibleNavGroups));
    setMobileMenuOpen(false);
  }, [pathname, visibleNavGroups]);

  const tanpaMenu = !firstAllowedAdminPath(user, cfg);
  const tadinyaTanpaMenu = useRef(false);
  useEffect(() => {
    // Menu dibuka kembali: beforeLoad memilih halaman yang kini boleh dibuka.
    if (tadinyaTanpaMenu.current && !tanpaMenu) void router.invalidate();
    tadinyaTanpaMenu.current = tanpaMenu;
  }, [tanpaMenu, router]);

  const tombolKeluar = (
    <Button
      variant="outline"
      title="Keluar"
      aria-label="Keluar"
      onClick={async () => {
        await logout();
        window.location.assign("/login-admin");
      }}
    >
      <LogOut className="h-4 w-4" />
      <span className="hidden sm:inline">Keluar</span>
    </Button>
  );

  if (tanpaMenu) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-4 text-center">
        <p className="text-base font-medium text-foreground">Belum ada menu yang dibuka untuk peran Anda. Hubungi Super Admin.</p>
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={menyegarkan} onClick={perbaruiData}>Periksa lagi</Button>
          {tombolKeluar}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex">
        
        {/* Mobile Menu Overlay */}
        {mobileMenuOpen && (
          <div 
            className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Sidebar */}
        <aside className={cn(
            "shell-sidebar print:hidden w-72 shrink-0 border-r border-border bg-card transition-[width] duration-200 lg:sticky lg:top-0 lg:block lg:h-screen lg:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            sidebarCollapsed ? "lg:w-16" : "lg:w-72",
            mobileMenuOpen ? "fixed inset-y-0 left-0 z-50 h-screen overflow-y-auto" : "hidden",
          )} id="admin-sidebar">
            <div className={cn(
              "flex h-16 items-center border-b border-border",
              sidebarCollapsed ? "justify-between px-2 lg:h-auto lg:flex-col lg:justify-center lg:gap-2 lg:py-3" : "justify-between px-5",
            )}>
              <div className={cn("flex min-w-0 items-center gap-3 rounded-lg bg-primary px-3 py-1.5 text-primary-foreground", sidebarCollapsed && "lg:justify-center lg:px-1.5")} title={sidebarCollapsed ? appName : undefined}>
                {cfg.appLogo ? (
                  <img src={cfg.appLogo} alt="" className={cn("h-7 w-auto object-contain", sidebarCollapsed && "lg:h-7 lg:w-7")} />
                ) : (
                  <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-md bg-primary-foreground text-primary text-ui font-semibold">
                    {appName.trim().charAt(0).toUpperCase() || "C"}
                  </span>
                )}
                <span className={cn("truncate text-base font-semibold tracking-tight text-primary-foreground", sidebarCollapsed && "lg:hidden")}>{appName}</span>
              </div>
              <div className="flex items-center gap-1">
                {mobileMenuOpen && (
                  <Button variant="ghost" size="icon" title="Tutup menu navigasi" aria-label="Tutup menu navigasi" className="lg:hidden h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setMobileMenuOpen(false)}>
                    <X className="h-5 w-5" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  title={sidebarCollapsed ? "Lebarkan sidebar" : "Ciutkan sidebar"}
                  aria-label={sidebarCollapsed ? "Lebarkan sidebar" : "Ciutkan sidebar"}
                  aria-controls="admin-sidebar"
                  aria-pressed={sidebarCollapsed}
                  className="hidden h-8 w-8 shrink-0 text-muted-foreground hover:bg-accent hover:text-foreground lg:inline-flex"
                  onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
                >
                  {sidebarCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <nav aria-label="Navigasi administrasi" className="flex flex-col gap-5 p-3">
              {canAccessAdminPath(user, dashboardNavItem.to, cfg) && (
                <SidebarLink
                  item={dashboardNavItem}
                  isActive={isNavItemActive(dashboardNavItem, pathname)}
                  sidebarCollapsed={sidebarCollapsed}
                />
              )}

              {visibleNavGroups.map((group) => {
                const isOpen = openGroupId === group.id;
                const GroupIcon = group.icon;
                const panelId = `admin-nav-${group.id}`;

                return (
                  <div key={group.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      title={sidebarCollapsed ? group.label : undefined}
                      onClick={() => setOpenGroupId(isOpen ? undefined : group.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left text-ui font-semibold transition-colors",
                        sidebarCollapsed && "lg:justify-center lg:px-0",
                        group.items.some((item) => isNavItemActive(item, pathname))
                          ? "text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <GroupIcon strokeWidth={2.25} className="h-6 w-6 shrink-0" />
                        <span className={cn("truncate", sidebarCollapsed && "lg:sr-only")}>{group.label}</span>
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={cn(
                          "h-4 w-4 shrink-0 transition-transform duration-150",
                          sidebarCollapsed && "lg:hidden",
                          isOpen && "rotate-180",
                        )}
                      />
                    </button>

                    {isOpen && (
                      <div id={panelId} className={cn("ml-4 mt-1 flex flex-col gap-1 border-l border-border pl-2", sidebarCollapsed && "lg:ml-0 lg:border-l-0 lg:pl-0")}>
                        {group.items.map((item) => (
                          <SidebarLink
                            key={item.to}
                            item={item}
                            isActive={isNavItemActive(item, pathname)}
                            sidebarCollapsed={sidebarCollapsed}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </aside>

        <div className="flex min-h-screen flex-1 flex-col min-w-0">

          <header className="sticky top-0 z-30 flex items-center justify-between gap-4 bg-background px-4 py-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                variant="ghost"
                size="icon"
                title="Buka menu navigasi"
                aria-label="Buka menu navigasi"
                className="shrink-0 lg:hidden print:hidden"
                onClick={() => setMobileMenuOpen(true)}
              >
                <Menu className="h-5 w-5" />
              </Button>
              <HeaderIcon aria-hidden="true" strokeWidth={2.25} className="hidden h-8 w-8 shrink-0 text-foreground sm:block" />
              <div className="min-w-0">
                <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-label text-muted-foreground">
                  {activeGroup && (
                    <>
                      <span className="hidden max-w-48 truncate sm:inline">{activeGroup.label}</span>
                      <ChevronRight aria-hidden="true" className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                    </>
                  )}
                  <span aria-current="page" className="truncate">
                    {activeNavItem?.label ?? "Administrasi"}
                  </span>
                </nav>
                {/* AdminPageHeader portals the page's own title and description in here. */}
                <div id="admin-page-title" className="peer min-w-0" />
                <p className="hidden truncate text-title font-semibold tracking-tight text-foreground peer-empty:block">
                  {activeNavItem?.label ?? "Administrasi"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2 print:hidden">
              <div role="group" aria-label={`Akun ${user.namaLengkap}`} className="hidden max-w-[300px] items-center gap-2 px-2 sm:flex">
                <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-label font-semibold text-primary-foreground">
                  {userInitials}
                </span>
                <span className="max-w-36 truncate text-ui font-medium text-foreground">{user.namaLengkap}</span>
                <Badge variant="outline" className="shrink-0">
                  {user.role}
                </Badge>
              </div>
              <Button
                variant="outline"
                size="icon"
                onClick={perbaruiData}
                disabled={menyegarkan}
                title="Perbarui data"
                aria-label="Perbarui data"
              >
                <RefreshCw aria-hidden="true" className={cn("h-4 w-4", menyegarkan && "animate-spin")} />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={toggleTheme}
                title="Ganti tema"
                aria-label="Ganti tema"
              >
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>
              {tombolKeluar}
            </div>
          </header>
          <main className="flex-1 p-4 lg:p-6">
            {loadFailed && (
              <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm font-medium text-destructive">
                Data terbaru gagal dimuat. Yang tampil bisa berbeda dari data di server.
                <Button variant="outline" size="sm" disabled={menyegarkan} onClick={perbaruiData}>Coba lagi</Button>
              </div>
            )}
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
