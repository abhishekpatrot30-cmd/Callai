"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardSidebar from "@/components/DashboardSidebar";
import AssistantChat from "@/components/assistant/AssistantChat";
import type { UserPreference } from "@/types/assistant";

export default function AssistantPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const [preference, setPreference] = useState<UserPreference | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      api
        .getAssistantPreferences()
        .then(setPreference)
        .catch(() => setPreference(null));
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
              AI Assistant
            </h1>
          </div>
          <AssistantChat preference={preference} />
        </main>
      </div>
    </div>
  );
}
