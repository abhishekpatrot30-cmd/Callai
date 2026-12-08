"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  ChevronDown,
  LogOut,
  Menu,
  Search,
  Settings,
  User as UserIcon,
  Phone,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import AIStatusIndicator, { type AIAssistantState } from "./AIStatusIndicator";
import ThemeToggle from "./ThemeToggle";

interface TopNavigationProps {
  pageTitle: string;
  aiState: AIAssistantState;
  aiStatusDetail?: string;
  unreadCount: number;
  onOpenNotifications: () => void;
  onOpenMobileMenu: () => void;
  onSelectCallDetail: (callId: number) => void;
  user: {
    full_name?: string;
    email?: string;
  } | null;
  onLogout: () => void;
}

export default function TopNavigation({
  pageTitle,
  aiState,
  aiStatusDetail,
  unreadCount,
  onOpenNotifications,
  onOpenMobileMenu,
  onSelectCallDetail,
  user,
  onLogout,
}: TopNavigationProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<{ calls: any[]; contacts: any[] }>({
    calls: [],
    contacts: [],
  });
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSearchDropdown(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults({ calls: [], contacts: [] });
      setShowSearchDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const [calls, contacts] = await Promise.all([
          api.searchCallHistory(q).catch(() => []),
          api.listContacts(q, 0, 5).catch(() => []),
        ]);
        setSearchResults({
          calls: Array.isArray(calls) ? calls.slice(0, 4) : [],
          contacts: Array.isArray(contacts) ? contacts.slice(0, 4) : [],
        });
        setShowSearchDropdown(true);
      } finally {
        setIsSearching(false);
      }
    }, 260);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  return (
    <header className="sticky top-0 z-30 h-16 bg-[#F6F8F4]/90 dark:bg-[#090B0A]/90 backdrop-blur-md border-b border-[#DCE4D5] dark:border-[#1E241E] px-4 sm:px-6 flex items-center justify-between gap-3">
      {/* Left: Mobile Trigger + Title */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-white dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2]"
        >
          <Menu className="w-4 h-4" />
        </button>
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight truncate">
            {pageTitle}
          </h1>
        </div>
      </div>

      {/* Center: Global Search */}
      <div ref={searchRef} className="relative hidden md:block flex-1 max-w-md mx-2">
        <Search className="w-4 h-4 text-[#566156] dark:text-[#A0A69D] absolute left-3.5 top-2.5" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => {
            if (searchQuery.trim().length >= 2) setShowSearchDropdown(true);
          }}
          placeholder="Search callers, contacts, or summaries..."
          aria-label="Global dashboard search"
          className="w-full pl-9 pr-4 py-2 rounded-xl text-xs bg-white dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] placeholder:text-[#A0A69D] focus:outline-none focus:border-[#B7F34A] transition-colors"
        />

        {showSearchDropdown && (
          <div className="absolute left-0 right-0 mt-2 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] shadow-2xl p-2 space-y-2 z-40">
            {isSearching ? (
              <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] px-3 py-2">
                Searching...
              </p>
            ) : searchResults.contacts.length === 0 && searchResults.calls.length === 0 ? (
              <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] px-3 py-2">
                No matching contacts or call records.
              </p>
            ) : (
              <>
                {searchResults.contacts.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-2.5 pt-1 text-[10px] font-bold uppercase tracking-wider text-[#A0A69D]">
                      Contacts
                    </p>
                    {searchResults.contacts.map((c) => (
                      <Link
                        key={`c-${c.id}`}
                        href="/contacts"
                        onClick={() => setShowSearchDropdown(false)}
                        className="flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-[#F6F8F4] dark:hover:bg-[#111411] text-xs"
                      >
                        <span className="flex items-center gap-2 font-semibold text-[#172017] dark:text-[#F5F7F2] truncate">
                          <Users className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                          {c.name}
                        </span>
                        <span className="text-[11px] text-[#566156] dark:text-[#A0A69D] font-mono">
                          {c.phone}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}

                {searchResults.calls.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-2.5 pt-1 text-[10px] font-bold uppercase tracking-wider text-[#A0A69D]">
                      Call Logs
                    </p>
                    {searchResults.calls.map((call) => (
                      <button
                        key={`call-${call.id}`}
                        type="button"
                        onClick={() => {
                          setShowSearchDropdown(false);
                          onSelectCallDetail(call.id);
                        }}
                        className="w-full text-left flex items-center justify-between px-2.5 py-2 rounded-xl hover:bg-[#F6F8F4] dark:hover:bg-[#111411] text-xs"
                      >
                        <span className="flex items-center gap-2 font-semibold text-[#172017] dark:text-[#F5F7F2] truncate">
                          <Phone className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                          {call.contact?.name || call.recipient_phone}
                        </span>
                        <span className="text-[10px] text-[#566156] dark:text-[#A0A69D] truncate max-w-[140px]">
                          {call.summary || call.status}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Right: AI Status, Notifications, Theme, User Menu */}
      <div className="flex items-center gap-2">
        <div className="hidden sm:block">
          <AIStatusIndicator state={aiState} detail={aiStatusDetail} />
        </div>

        <button
          type="button"
          onClick={onOpenNotifications}
          aria-label="Open notifications"
          className="relative p-2 rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-white dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-all active:scale-95"
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#B7F34A] text-[#090B0A] text-[9px] font-extrabold flex items-center justify-center">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </button>

        <ThemeToggle />

        <div ref={profileRef} className="relative">
          <button
            type="button"
            onClick={() => setProfileOpen((v) => !v)}
            className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-white dark:bg-[#191D19] hover:border-[#B7F34A] transition-colors"
            aria-expanded={profileOpen}
            aria-label="User profile menu"
          >
            <div className="w-6 h-6 rounded-lg bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] flex items-center justify-center text-[11px] font-extrabold">
              {user?.full_name?.charAt(0)?.toUpperCase() || "U"}
            </div>
            <span className="hidden sm:inline text-xs font-semibold text-[#172017] dark:text-[#F5F7F2] max-w-[90px] truncate">
              {user?.full_name?.split(" ")[0] || "Account"}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-[#566156] dark:text-[#A0A69D]" />
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-48 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] shadow-2xl p-1.5 space-y-0.5 z-40">
              <Link
                href="/profile"
                onClick={() => setProfileOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-[#172017] dark:text-[#F5F7F2] hover:bg-[#EEF2EA] dark:hover:bg-[#111411]"
              >
                <UserIcon className="w-3.5 h-3.5" />
                <span>Profile & Account</span>
              </Link>
              <Link
                href="/settings"
                onClick={() => setProfileOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-[#172017] dark:text-[#F5F7F2] hover:bg-[#EEF2EA] dark:hover:bg-[#111411]"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Settings</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
