import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { Toaster } from "@/components/ui/sonner";
import { APPEARANCE_INIT_SCRIPT } from "@/lib/cbt/theme-store";
import { getZonaWaktuServer } from "@/lib/server/snapshot/functions";
import { aturZona, zonaSekarang } from "@/lib/cbt/time";
import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-semibold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:bg-foreground/85"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const showDetails = import.meta.env.DEV;
  const errorDetails = error instanceof Error ? error.stack ?? error.message : String(error);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        {showDetails && (
          <details open className="mt-5 text-left">
            <summary className="cursor-pointer text-sm font-medium text-foreground">
              Detail error (development)
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-destructive/30 bg-destructive/5 p-3 text-left text-label text-destructive">
              {errorDetails}
            </pre>
          </details>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-colors hover:bg-foreground/85"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "CBT-MAN — Aplikasi Ujian Berbasis Komputer" },
      { name: "description", content: "CBT-MAN — Aplikasi ujian berbasis komputer" },
      { name: "author", content: "CBT-MAN" },
      { property: "og:title", content: "CBT-MAN — Aplikasi Ujian Berbasis Komputer" },
      { property: "og:description", content: "CBT-MAN — Aplikasi ujian berbasis komputer" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    scripts: [{ children: APPEARANCE_INIT_SCRIPT }],
    links: [
      {
        rel: "preload",
        href: "/fonts/SNPro-Variable.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  // Bila gagal, zona yang sedang dipakai tetap berlaku; galat databasenya dilaporkan halaman itu sendiri.
  loader: async () => aturZona(await getZonaWaktuServer().catch(zonaSekarang)),
  staleTime: Infinity,
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className="overscroll-none">
      <head>
        <HeadContent />
      </head>
      <body className="overscroll-none">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const zona = Route.useLoaderData();
  // Saat hidrasi loader tidak dijalankan lagi, jadi zona dari server dipasang sebelum halaman pertama dirender.
  // Hanya sekali: sesudahnya zona mengikuti Pengaturan.
  useState(() => aturZona(zona));

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster />
    </QueryClientProvider>
  );
}
