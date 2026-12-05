"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Zap } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import DashboardSidebar from "@/components/DashboardSidebar";
import AutomationForm from "@/components/automations/AutomationForm";

export default function CreateAutomationPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [user, authLoading, router]);

  if (authLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Checking authentication...</p>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <DashboardSidebar />

      <div className="flex-1 min-w-0 space-y-6">
        <div className="space-y-2">
          <Link
            href="/automations"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Smart Automations</span>
          </Link>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Zap className="w-7 h-7 text-brand-600 dark:text-brand-400" />
            <span>Create Smart Automation</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Configure a one-time or recurring AI calling schedule in English, Hindi, or Kannada with explicit consent confirmation.
          </p>
        </div>

        <AutomationForm
          onSuccess={(created) => {
            router.push(`/automations/${created.id}`);
          }}
        />
      </div>
    </div>
  );
}
