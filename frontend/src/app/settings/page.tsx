"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardSidebar from "@/components/DashboardSidebar";
import PersonalPreferenceForm from "@/components/assistant/PersonalPreferenceForm";
import InboundRouteCard from "@/components/assistant/InboundRouteCard";
import WorkspaceManager from "@/components/assistant/WorkspaceManager";
import type { UserPreference } from "@/types/assistant";

export default function SettingsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const [preference, setPreference] = useState<UserPreference | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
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
              AI Assistant Settings
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Manage your personal assistant preferences, timezone, language, and call confirmation policies.
            </p>
          </div>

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
