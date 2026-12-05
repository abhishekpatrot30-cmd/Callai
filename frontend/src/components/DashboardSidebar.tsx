"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";
import {
  LayoutDashboard,
  Users,
  Sparkles,
  Mic,
  Calendar,
  History,
  Settings,
  ShieldCheck,
  LogOut,
  ChevronRight,
  Menu,
  X,
  PlusCircle,
  PhoneCall,
  Zap,
  Bot,
  SlidersHorizontal,
  MessageSquare,
  Bell,
  BarChart3,
  CreditCard
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";

interface DashboardSidebarProps {
  onQuickAddContact?: () => void;
}

export default function DashboardSidebar({ onQuickAddContact }: DashboardSidebarProps) {
  const pathname = usePathname();
  const { user, logout, isAdmin } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => {
    if (!user) return;
    api
      .listNotifications({ unread_only: true, limit: 1 })
      .then((res) => setUnreadNotifications(res.unread_count || 0))
      .catch(() => setUnreadNotifications(0));
  }, [user, pathname]);

  const navItems = [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/assistant", label: "AI Assistant", icon: Bot },
    { href: "/conversations", label: "Conversations", icon: MessageSquare },
    { href: "/notifications", label: "Notifications", icon: Bell },
    { href: "/calls", label: "Calls", icon: PhoneCall },
    { href: "/contacts", label: "Contacts", icon: Users },
    { href: "/composer", label: "Create Message", icon: Sparkles },
    { href: "/voices", label: "Voice Studio", icon: Mic },
    { href: "/schedules", label: "Schedules", icon: Calendar },
    { href: "/automations", label: "Automations", icon: Zap },
    { href: "/history", label: "Call History", icon: History },
    { href: "/usage", label: "Usage Metrics", icon: BarChart3 },
    { href: "/billing", label: "Plan & Billing", icon: CreditCard },
    ...(isAdmin ? [{ href: "/admin", label: "Admin Panel", icon: ShieldCheck }] : []),
    { href: "/settings", label: "AI Settings", icon: SlidersHorizontal },
    { href: "/profile", label: "Profile & Account", icon: Settings },
  ];

  const isActive = (href: string) =>
    pathname === href || (href === "/automations" && pathname.startsWith("/automations"));

  return (
    <>
      {/* Mobile Bar Trigger */}
      <div className="lg:hidden flex items-center justify-between p-3.5 mb-4 rounded-2xl glass-card border border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-600 text-white flex items-center justify-center font-bold text-xs shadow-sm">
            {user?.full_name?.charAt(0) || "U"}
          </div>
          <div className="text-left">
            <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
              {user?.full_name || "CallMate User"}
            </p>
            <p className="text-[10px] text-slate-500 capitalize">
              Dashboard Navigation
            </p>
          </div>
        </div>
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label="Toggle navigation menu"
        >
          {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile Drawer Dropdown */}
      {mobileMenuOpen && (
        <div className="lg:hidden mb-6 p-4 rounded-2xl glass-card border border-brand-200 dark:border-brand-900 shadow-glow space-y-2 animate-in fade-in duration-200">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-medium transition-all ${
                    active
                      ? "bg-brand-500/10 text-brand-600 dark:text-brand-300 font-bold border border-brand-500/20"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Icon className={`w-4 h-4 ${active ? "text-brand-600 dark:text-brand-300" : "text-slate-400"}`} />
                    <span>{item.label}</span>
                  </div>
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-brand-500" />}
                </Link>
              );
            })}
          </nav>

          {onQuickAddContact && (
            <button
              onClick={() => {
                setMobileMenuOpen(false);
                onQuickAddContact();
              }}
              className="w-full mt-2 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 transition-colors"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Quick Add Contact</span>
            </button>
          )}
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 xl:w-72 shrink-0">
        <div className="glass-card p-4 rounded-3xl border border-slate-200/90 dark:border-slate-800/80 shadow-card sticky top-24 space-y-6">
          {/* User mini badge */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-b from-slate-50 to-white dark:from-slate-900/60 dark:to-slate-900/30 border border-slate-200/80 dark:border-slate-800/80 flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-brand-600 via-indigo-600 to-purple-600 text-white flex items-center justify-center font-extrabold text-base shadow-glow shrink-0">
              {user?.full_name?.charAt(0) || "U"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {user?.full_name || "CallMate User"}
                </p>
                {user?.email_verified && (
                  <span title="Verified Account">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {user?.email}
              </p>
            </div>
          </div>

          {/* Quick Actions in Sidebar */}
          {onQuickAddContact && (
            <button
              onClick={onQuickAddContact}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Add New Contact</span>
            </button>
          )}

          {/* Nav List */}
          <div className="space-y-1">
            <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1.5">
              Dashboard Menu
            </p>
            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-medium transition-all group ${
                      active
                        ? "bg-brand-500/10 text-brand-600 dark:text-brand-300 font-bold border border-brand-500/20 shadow-xs"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`p-1.5 rounded-lg transition-colors ${
                        active
                          ? "bg-brand-500 text-white"
                          : "text-slate-500 dark:text-slate-400 group-hover:text-brand-500 group-hover:bg-brand-50 dark:group-hover:bg-brand-950/40"
                      }`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <span>{item.label}</span>
                      {item.href === "/assistant" && unreadNotifications > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[9px] font-bold leading-none">
                          {unreadNotifications}
                        </span>
                      )}
                    </div>
                    {active ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-brand-500" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* Online AI Receptionist Status (matching reference image) */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
            <Link
              href="/calls"
              className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/60 text-xs hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 transition-colors group"
            >
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="font-semibold text-emerald-800 dark:text-emerald-300">Online</span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 group-hover:text-emerald-700 dark:group-hover:text-emerald-300 transition-colors">
                AI Receptionist ›
              </span>
            </Link>

            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-2 pt-1">
              <span>Active Voice</span>
              <span className="font-semibold text-brand-600 dark:text-brand-400 capitalize">
                {user?.preferred_voice || "alloy"}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-2">
              <span>Language</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300 uppercase">
                {user?.preferred_language || "en"}
              </span>
            </div>

            <button
              onClick={() => logout()}
              className="w-full mt-3 flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log out</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

