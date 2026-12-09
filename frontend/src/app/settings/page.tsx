"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ShieldCheck,
  Users,
  Mail,
  PhoneIncoming,
  CheckCircle2,
  Save,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardSidebar from "@/components/DashboardSidebar";
import PersonalPreferenceForm from "@/components/assistant/PersonalPreferenceForm";
import InboundRouteCard from "@/components/assistant/InboundRouteCard";
import WorkspaceManager from "@/components/assistant/WorkspaceManager";
import { getContactPermissionAckKey } from "@/components/ContactPermissionModal";
import type { UserPreference } from "@/types/assistant";

export default function SettingsPage() {
  const { user, updateUser, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const [preference, setPreference] = useState<UserPreference | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Contacts & Privacy Permissions state
  const [allowContactsAccess, setAllowContactsAccess] = useState(true);
  const [allowEmailContactDisplay, setAllowEmailContactDisplay] = useState(false);
  const [allowAiCallAnswering, setAllowAiCallAnswering] = useState(true);
  const [permSaving, setPermSaving] = useState(false);
  const [permStatus, setPermStatus] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      setAllowEmailContactDisplay(Boolean(user.allow_profile_sharing));
      setIsLoading(true);
      api
        .getAssistantPreferences()
        .then((pref) => {
          setPreference(pref);
          setError(null);
        })
        .catch((err: any) => setError(err.message || "Failed to load preferences."))
        .finally(() => setIsLoading(false));
    }
  }, [user, authLoading, router]);

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setPermSaving(true);
    setPermStatus(null);
    try {
      const res = await api.completeOnboarding({
        preferred_language: user.preferred_language || preference?.preferred_language || "en",
        preferred_voice: user.preferred_voice || preference?.preferred_voice || "alloy",
        phone: user.phone || undefined,
        timezone: user.timezone || "Asia/Kolkata",
        allow_profile_sharing: allowEmailContactDisplay,
        allow_contacts_access: allowContactsAccess,
        allow_ai_call_answering: allowAiCallAnswering,
      });

      if (typeof window !== "undefined") {
        if (allowContactsAccess && allowEmailContactDisplay) {
          localStorage.setItem(getContactPermissionAckKey(user.id), "granted");
        } else {
          localStorage.removeItem(getContactPermissionAckKey(user.id));
        }
      }

      updateUser({
        ...(res?.user || {}),
        allow_profile_sharing: allowEmailContactDisplay,
        onboarding_completed: true,
      });
      setPermStatus({
        type: "ok",
        text: "Contact list & email contact-details permissions updated successfully.",
      });
    } catch (err: any) {
      setPermStatus({
        type: "err",
        text: err?.message || "Failed to save permission settings.",
      });
    } finally {
      setPermSaving(false);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex flex-col lg:flex-row gap-6">
        <DashboardSidebar />
        <main className="flex-1 min-w-0 space-y-5">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              AI Assistant Settings &amp; Permissions
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Manage your contact list permissions, email-based contact auto-display, AI preferences, and phone routing.
            </p>
          </div>

          {/* Contacts & Email Lookup Permissions Card */}
          <form
            onSubmit={handleSavePermissions}
            className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="flex items-center gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Contacts &amp; Privacy Permissions
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Allow permission to import your full contact list and automatically show saved contact details when entering an email.
                </p>
              </div>
            </div>

            {permStatus && (
              <div
                className={`p-3 rounded-2xl text-xs flex items-center gap-2 border ${
                  permStatus.type === "ok"
                    ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                }`}
              >
                {permStatus.type === "ok" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{permStatus.text}</span>
              </div>
            )}

            <div className="space-y-2.5">
              <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowContactsAccess}
                  onChange={(e) => setAllowContactsAccess(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-brand-600 shrink-0"
                />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-brand-500" />
                    <span>Allow Full Contact List Import &amp; Storage</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Required to import or share your complete phone/Google contacts list into CallMate AI.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowEmailContactDisplay}
                  onChange={(e) => setAllowEmailContactDisplay(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-brand-600 shrink-0"
                />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-brand-500" />
                    <span>Allow Email-Based Automatic Contact Details Display</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    When you enter or add an email, automatically display all saved contact details and phone numbers linked to that email.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowAiCallAnswering}
                  onChange={(e) => setAllowAiCallAnswering(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-brand-600 shrink-0"
                />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <PhoneIncoming className="w-3.5 h-3.5 text-brand-500" />
                    <span>Allow AI Assistant to Answer Unanswered Calls</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Automatically answer incoming calls when you don&apos;t pick up and display them live on the website.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={permSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{permSaving ? "Saving..." : "Save Permission Settings"}</span>
              </button>
            </div>
          </form>

          {isLoading ? (
            <div className="glass-card p-8 rounded-3xl border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">
              Loading your preferences...
            </div>
          ) : error ? (
            <div className="glass-card p-4 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : preference ? (
            <>
              <PersonalPreferenceForm
                initialPreference={preference}
                onSaved={(updated) => setPreference(updated)}
              />
              <InboundRouteCard />
              <WorkspaceManager />
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
