"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import {
  LayoutGrid,
  Bot,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  Briefcase,
  SlidersHorizontal,
  Sparkles,
  Users,
  History,
  Bell,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  X,
  PhoneIncoming,
  Voicemail,
  Calendar,
  Zap,
  Mic,
  CreditCard,
} from "lucide-react";

export interface SidebarNavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

interface SidebarProps {
  activeId: string;
  onSelectSection?: (id: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  unreadCount: number;
  user: {
    full_name?: string;
    email?: string;
  } | null;
  onLogout: () => void;
}

export default function Sidebar({
  activeId,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  unreadCount,
  user,
  onLogout,
}: SidebarProps) {
  const pathname = usePathname();

  const primaryItems: SidebarNavItem[] = [
    { id: "overview", label: "Overview", href: "/dashboard", icon: LayoutGrid },
    { id: "assistant", label: "AI Assistant", href: "/assistant", icon: Bot },
    { id: "ai-call-manager", label: "AI Call Manager", href: "/call-manager", icon: SlidersHorizontal },
    { id: "call-rules", label: "Call Rules", href: "/call-manager?tab=rules", icon: ShieldAlert },
    { id: "everyday-calls", label: "Everyday Calls", href: "/call-manager?tab=everyday", icon: ShieldCheck },
    { id: "business-assistant", label: "Business Assistant", href: "/call-manager?tab=business", icon: Briefcase },
    { id: "contacts", label: "Contacts", href: "/contacts", icon: Users },
    { id: "history", label: "Call History", href: "/history", icon: History },
    { id: "ai-training", label: "AI Training", href: "/call-manager?tab=training", icon: Sparkles },
    { id: "notifications", label: "Notifications", href: "/notifications", icon: Bell, badge: unreadCount },
    { id: "settings", label: "Settings", href: "/settings", icon: Settings },
  ];

  const workspaceTools: SidebarNavItem[] = [
    { id: "calls-dialer", label: "Call Dialer", href: "/calls", icon: PhoneCall },
    { id: "incoming-calls", label: "Incoming Calls", href: "/incoming-calls", icon: PhoneIncoming },
    { id: "voicemail", label: "Voicemail", href: "/voicemail", icon: Voicemail },
    { id: "schedules", label: "Schedule Call", href: "/schedules", icon: Calendar },
    { id: "automations", label: "Automations", href: "/automations", icon: Zap },
    { id: "voices", label: "Voice Studio", href: "/voices", icon: Mic },
    { id: "billing", label: "Usage & Billing", href: "/billing", icon: CreditCard },
  ];

  const handleItemClick = (item: SidebarNavItem, e: React.MouseEvent) => {
    if (item.href === "/dashboard#quick-call-rules" && pathname === "/dashboard") {
      e.preventDefault();
      const target = document.getElementById("quick-call-rules");
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      onSelectSection?.(item.id);
    } else {
      onSelectSection?.(item.id);
    }
    onCloseMobile();
  };

  const renderLink = (item: SidebarNavItem, isCompact: boolean) => {
    const Icon = item.icon;
    const isActive = activeId === item.id;
    return (
      <Link
        key={item.id}
        href={item.href}
        onClick={(e) => handleItemClick(item, e)}
        title={isCompact ? item.label : undefined}
        className={`relative flex items-center ${
          isCompact ? "justify-center px-2" : "justify-between px-3"
        } py-2.5 rounded-xl text-xs font-medium transition-colors group ${
          isActive
            ? "text-[#090B0A] font-bold"
            : "text-[#566156] dark:text-[#A0A69D] hover:text-[#172017] dark:hover:text-[#F5F7F2] hover:bg-[#EEF2EA]/80 dark:hover:bg-[#191D19]"
        }`}
      >
        {isActive && (
          <motion.span
            layoutId="callmateSidebarActive"
            transition={{ type: "spring", stiffness: 360, damping: 32 }}
            className="absolute inset-0 rounded-xl bg-[#B7F34A] shadow-sm"
          />
        )}

        <span className="relative z-10 flex items-center gap-2.5 min-w-0">
          <Icon className="w-4 h-4 shrink-0" />
          {!isCompact && <span className="truncate">{item.label}</span>}
        </span>

        {!isCompact && item.badge !== undefined && item.badge > 0 && (
          <span
            className={`relative z-10 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
              isActive
                ? "bg-[#090B0A] text-[#B7F34A]"
                : "bg-[#B7F34A]/20 text-[#172017] dark:bg-[#B7F34A]/20 dark:text-[#B7F34A]"
            }`}
          >
            {item.badge}
          </span>
        )}
      </Link>
    );
  };

  const renderNavContent = (isCompact: boolean) => (
    <div className="flex flex-col h-full">
      {/* Brand Header */}
      <div
        className={`flex items-center ${
          isCompact ? "justify-center px-2" : "justify-between px-4"
        } h-16 border-b border-[#DCE4D5] dark:border-[#1E241E]`}
      >
        <Link href="/dashboard" className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#B7F34A] text-[#090B0A] flex items-center justify-center shadow-sm shrink-0">
            <PhoneCall className="w-4 h-4 stroke-[2.4]" />
          </div>
          {!isCompact && (
            <div className="min-w-0">
              <p className="text-sm font-extrabold tracking-tight text-[#172017] dark:text-[#F5F7F2] truncate">
                CallMate AI
              </p>
              <p className="text-[10px] text-[#566156] dark:text-[#A0A69D] truncate">
                Personal Voice AI
              </p>
            </div>
          )}
        </Link>

        {!mobileOpen && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-[#566156] dark:text-[#A0A69D] hover:text-[#172017] dark:hover:text-[#F5F7F2] hover:bg-[#EEF2EA] dark:hover:bg-[#191D19] transition-colors"
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        )}

        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-lg text-[#566156] dark:text-[#A0A69D] hover:bg-[#EEF2EA] dark:hover:bg-[#191D19]"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Navigation Links */}
      <nav aria-label="Dashboard Sidebar" className="flex-1 overflow-y-auto px-2.5 py-4 space-y-4">
        <div className="space-y-1">
          {primaryItems.map((item) => renderLink(item, isCompact))}
        </div>

        <div className="pt-3 border-t border-[#DCE4D5] dark:border-[#1E241E] space-y-1">
          {!isCompact && (
            <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#A0A69D]">
              Calling & Studio
            </p>
          )}
          {workspaceTools.map((item) => renderLink(item, isCompact))}
        </div>
      </nav>

      {/* Bottom User Profile */}
      <div className="p-3 border-t border-[#DCE4D5] dark:border-[#1E241E]">
        <div
          className={`flex items-center ${
            isCompact ? "justify-center" : "justify-between gap-2"
          } p-2 rounded-xl bg-[#EEF2EA]/80 dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]`}
        >
          <Link href="/profile" onClick={onCloseMobile} className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] flex items-center justify-center text-xs font-extrabold shrink-0">
              {user?.full_name?.charAt(0)?.toUpperCase() || "U"}
            </div>
            {!isCompact && (
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2] truncate">
                  {user?.full_name || "CallMate User"}
                </p>
                <p className="text-[10px] text-[#566156] dark:text-[#A0A69D] truncate">
                  {user?.email || ""}
                </p>
              </div>
            )}
          </Link>
          {!isCompact && (
            <button
              type="button"
              onClick={onLogout}
              title="Log out"
              aria-label="Log out"
              className="p-1.5 rounded-lg text-[#566156] dark:text-[#A0A69D] hover:text-rose-500 hover:bg-rose-500/10 transition-colors shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-screen bg-[#FFFFFF] dark:bg-[#111411] border-r border-[#DCE4D5] dark:border-[#1E241E] transition-all duration-300 ${
          collapsed ? "w-[76px]" : "w-64"
        }`}
      >
        {renderNavContent(collapsed)}
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full bg-[#FFFFFF] dark:bg-[#111411] border-r border-[#DCE4D5] dark:border-[#1E241E] shadow-2xl">
            {renderNavContent(false)}
          </aside>
        </div>
      )}
    </>
  );
}
