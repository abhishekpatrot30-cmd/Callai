"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, CheckCircle2, AlertCircle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardSidebar from "@/components/DashboardSidebar";
import type { Subscription, SubscriptionPlan } from "@/types/assistant";

export default function BillingPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadBilling = async () => {
    setIsLoading(true);
    try {
      const [pList, mySub] = await Promise.all([
        api.listSubscriptionPlans(),
        api.getMySubscription(),
      ]);
      setPlans(pList);
      setSubscription(mySub);
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Failed to load subscription plans." });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) loadBilling();
  }, [user, authLoading, router]);

  const handleSelectPlan = async (planCode: string) => {
    setBusyCode(planCode);
    setStatusMsg(null);
    try {
      const updated = await api.selectSubscriptionPlan(planCode);
      setSubscription(updated);
      setStatusMsg({ type: "success", text: `Subscription updated to ${updated.plan.name}.` });
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Could not change subscription plan." });
    } finally {
      setBusyCode(null);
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
              Subscription Plans & Billing
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Configurable plans enforced on the backend. Active plan:{" "}
              <strong>{subscription?.plan.name || "Loading..."}</strong>
            </p>
          </div>

          {statusMsg && (
            <div
              className={`p-3 rounded-2xl text-xs flex items-center gap-2 border ${
                statusMsg.type === "success"
                  ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 text-emerald-700"
                  : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 text-rose-700"
              }`}
            >
              {statusMsg.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {isLoading ? (
            <div className="glass-card p-8 rounded-3xl text-center text-sm text-slate-500">
              Loading plans...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {plans.map((plan) => {
                const isCurrent = subscription?.plan.code === plan.code;
                return (
                  <div
                    key={plan.id}
                    className={`glass-card p-6 rounded-3xl border flex flex-col justify-between space-y-4 ${
                      isCurrent
                        ? "border-brand-500 ring-2 ring-brand-500/20"
                        : "border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                          {plan.name}
                        </h2>
                        <CreditCard className="w-5 h-5 text-brand-500" />
                      </div>
                      <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
                        INR {plan.monthly_price_inr}
                        <span className="text-xs font-normal text-slate-500"> / month</span>
                      </p>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <li>Call Minutes: {plan.monthly_call_minutes_limit} min/mo</li>
                        <li>AI Tokens: {plan.monthly_ai_tokens_limit.toLocaleString()} / mo</li>
                        <li>Speech STT: {plan.monthly_stt_seconds_limit} sec/mo</li>
                        <li>TTS Output: {plan.monthly_tts_chars_limit.toLocaleString()} chars/mo</li>
                        <li>Audio Storage: {plan.storage_mb_limit} MB</li>
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={isCurrent || busyCode === plan.code}
                      onClick={() => handleSelectPlan(plan.code)}
                      className={`w-full py-2.5 rounded-2xl text-xs font-bold transition-all ${
                        isCurrent
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 cursor-default"
                          : "bg-gradient-to-r from-brand-600 to-indigo-600 text-white hover:from-brand-500 hover:to-indigo-500 disabled:opacity-50"
                      }`}
                    >
                      {isCurrent
                        ? "Current Active Plan"
                        : busyCode === plan.code
                        ? "Updating..."
                        : `Select ${plan.name}`}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
