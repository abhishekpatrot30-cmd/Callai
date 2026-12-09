"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Navbar from "@/components/Navbar";
import NotificationToast from "@/components/NotificationToast";
import WorkspaceShell from "@/components/dashboard/WorkspaceShell";

const WORKSPACE_PREFIXES = [
  "/assistant",
  "/call-manager",
  "/calls",
  "/incoming-calls",
  "/voicemail",
  "/outgoing-calls",
  "/upcoming-calls",
  "/contacts",
  "/history",
  "/voices",
  "/schedules",
  "/automations",
  "/conversations",
  "/notifications",
  "/usage",
  "/billing",
  "/profile",
  "/settings",
  "/voice-settings",
];

export default function AppShellWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const isDashboard = pathname === "/dashboard";
  const isWorkspaceRoute = WORKSPACE_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  if (isDashboard) {
    return (
      <>
        <NotificationToast />
        <div className="min-h-screen w-full">{children}</div>
      </>
    );
  }

  if (isWorkspaceRoute) {
    return (
      <>
        <NotificationToast />
        <WorkspaceShell>{children}</WorkspaceShell>
      </>
    );
  }

  return (
    <>
      <Navbar />
      <NotificationToast />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {children}
      </main>
      <footer className="border-t border-slate-200/80 dark:border-slate-800/80 py-8 text-xs text-slate-500 dark:text-slate-400 bg-white/40 dark:bg-slate-950/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-900 dark:text-white">Ai-personalcallassistant</span>
            <span className="text-slate-400">—</span>
            <span>Your Personal AI Call Assistant</span>
          </div>
          <nav aria-label="Footer Navigation" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[12px]">
            <Link href="/#top" className="hover:text-brand-600 dark:hover:text-brand-400 transition-colors">Home</Link>
            <span>•</span>
            <Link href="/#features" className="hover:text-brand-600 dark:hover:text-brand-400 transition-colors">Features</Link>
            <span>•</span>
            <Link href="/login" className="hover:text-brand-600 dark:hover:text-brand-400 transition-colors">Login</Link>
            <span>•</span>
            <Link href="/register" className="font-semibold text-brand-600 dark:text-brand-400 hover:underline">Get Started</Link>
          </nav>
          <div className="text-[11px] text-slate-400">
            <span>© 2026 Ai-personalcallassistant</span>
          </div>
        </div>
      </footer>
    </>
  );
}
