"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Mail,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  RotateCcw
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

function VerifyEmailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, updateUser } = useAuth();

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    const qEmail = searchParams.get("email");
    if (qEmail) {
      setEmail(qEmail);
    } else if (user?.email) {
      setEmail(user.email);
    }
  }, [searchParams, user]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setStatusMessage({ type: "error", text: "Please enter the verification code sent to your email." });
      return;
    }

    setIsLoading(true);
    setStatusMessage(null);

    try {
      const res = await api.verifyEmail({ email: email.trim(), code: code.trim() });
      setStatusMessage({ type: "success", text: res.message || "Email verified successfully!" });
      updateUser({ email_verified: true });

      // After short pause, direct to phone verification or onboarding
      setTimeout(() => {
        if (user?.phone && !user.phone_verified) {
          router.push(`/verify-phone?phone=${encodeURIComponent(user.phone)}`);
        } else if (!user?.onboarding_completed) {
          router.push("/onboarding");
        } else {
          router.push("/dashboard");
        }
      }, 1200);
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err.message || "Failed to verify email. Please check your code." });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    if (resendCooldown > 0 || !email) return;

    setIsResending(true);
    setStatusMessage(null);

    try {
      const res = await api.resendEmailVerification({ email: email.trim() });
      if (res?.dev_code) {
        setCode(res.dev_code);
      }
      setStatusMessage({ type: "success", text: res.message || "A new verification code has been dispatched." });
      setResendCooldown(res?.dev_code ? 5 : 60);
    } catch (err: any) {
      if (err?.status === 429) {
        const match = String(err.message || "").match(/(\d+)\s*seconds/i);
        setResendCooldown(match ? Number(match[1]) : 60);
      }
      setStatusMessage({ type: "error", text: err.message || "Failed to resend code. Please try again later." });
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-10 px-4">
      <div className="glass-card max-w-md w-full p-6 sm:p-8 border border-slate-200 dark:border-slate-800 shadow-glow relative">
        <div className="text-center mb-6">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-600 via-indigo-600 to-blue-500 text-white flex items-center justify-center mx-auto mb-3 shadow-glow">
            <Mail className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Verify Your Email
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            We sent a verification code to{" "}
            <span className="font-semibold text-slate-800 dark:text-slate-200">{email || "your email address"}</span>
          </p>
        </div>

        {statusMessage && (
          <div
            role="alert"
            className={`mb-5 p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
              statusMessage.type === "success"
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900/50"
                : "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border-rose-200 dark:border-rose-900/50"
            }`}
          >
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-600" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        <form onSubmit={handleVerify} className="space-y-4">
          <div>
            <label htmlFor="email_display" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Account Email
            </label>
            <input
              id="email_display"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label htmlFor="code_input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              6-Digit Verification Code
            </label>
            <input
              id="code_input"
              type="text"
              required
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="••••••"
              className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-lg font-mono tracking-widest text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">Codes expire in 15 minutes</p>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all duration-200 disabled:opacity-50 flex items-center justify-center gap-2 focus-visible:ring-2 focus-visible:ring-brand-500 outline-none"
          >
            {isLoading ? (
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Verifying Email...</span>
              </div>
            ) : (
              <>
                <span>Confirm Verification</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={handleResend}
            disabled={isResending || resendCooldown > 0}
            className="font-semibold text-brand-600 dark:text-brand-400 hover:underline disabled:opacity-50 disabled:no-underline flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>
              {resendCooldown > 0
                ? `Resend available in ${resendCooldown}s`
                : isResending
                ? "Sending code..."
                : "Resend verification code"}
            </span>
          </button>

          <Link
            href={user?.phone ? `/verify-phone?phone=${encodeURIComponent(user.phone)}` : "/onboarding"}
            className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Skip for now →
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<div className="py-20 text-center text-xs text-slate-400">Loading verification...</div>}>
      <VerifyEmailContent />
    </Suspense>
  );
}
