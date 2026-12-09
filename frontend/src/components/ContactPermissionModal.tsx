"use client";

import React, { useState, useEffect } from "react";
import {
  ShieldCheck,
  Users,
  UserCheck,
  PhoneIncoming,
  Bell,
  X,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

interface ContactPermissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApproved: () => void;
  title?: string;
}

export function getContactPermissionAckKey(userId?: number | null): string {
  return `callmate_contact_perm_ack_${userId || "anon"}`;
}

export default function ContactPermissionModal({
  isOpen,
  onClose,
  onApproved,
  title = "Allow Phone & Contact Permissions",
}: ContactPermissionModalProps) {
  const { user, updateUser } = useAuth();

  const [allowContactsAccess, setAllowContactsAccess] = useState(true);
  const [allowProfileSharing, setAllowProfileSharing] = useState(true);
  const [allowAiCallAnswering, setAllowAiCallAnswering] = useState(true);
  const [allowPhoneAlerts, setAllowPhoneAlerts] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && user) {
      setAllowContactsAccess(true);
      setAllowProfileSharing(
        typeof user.allow_profile_sharing === "boolean" ? user.allow_profile_sharing : true
      );
      setAllowAiCallAnswering(true);
      setAllowPhoneAlerts(true);
      setErrorMsg(null);
    }
  }, [isOpen, user]);

  if (!isOpen) return null;

  const handleAllow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allowContactsAccess) {
      setErrorMsg("Please allow Contacts Access so CallMate works like your phone directory.");
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const res = await api.completeOnboarding({
        preferred_language: user?.preferred_language || "en",
        preferred_voice: user?.preferred_voice || "alloy",
        phone: user?.phone || undefined,
        timezone: user?.timezone || "Asia/Kolkata",
        allow_profile_sharing: allowProfileSharing,
        allow_contacts_access: allowContactsAccess,
        allow_ai_call_answering: allowAiCallAnswering,
      });

      if (allowAiCallAnswering && user?.phone) {
        await api.quickLinkInboundRoute().catch(() => undefined);
      }

      if (
        allowPhoneAlerts &&
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "default"
      ) {
        try {
          await Notification.requestPermission();
        } catch {
          // Ignore browsers blocking non-HTTPS notification prompts
        }
      }

      if (typeof window !== "undefined") {
        localStorage.setItem(getContactPermissionAckKey(user?.id), "granted");
      }

      updateUser({
        ...(res?.user || {}),
        allow_profile_sharing: allowProfileSharing,
        onboarding_completed: true,
      });

      onApproved();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not save permissions. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs">
      <div className="glass-card max-w-lg w-full max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 dark:border-slate-800 shadow-glow bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">{title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enable phone permissions so CallMate AI manages contacts &amp; calls just like your phone.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close permission dialog"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleAllow} className="p-5 sm:p-6 space-y-3 overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-[#B7F34A] transition-colors">
            <input
              type="checkbox"
              checked={allowContactsAccess}
              onChange={(e) => setAllowContactsAccess(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                <span>Allow Contacts &amp; Phone Book Access</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Save contacts directly and recognize callers by name on both web and mobile phones.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-[#B7F34A] transition-colors">
            <input
              type="checkbox"
              checked={allowProfileSharing}
              onChange={(e) => setAllowProfileSharing(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                <span>Allow Email Lookup &amp; Number Sync</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Automatically load the full list of registered numbers and contacts linked to an email.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-[#B7F34A] transition-colors">
            <input
              type="checkbox"
              checked={allowAiCallAnswering}
              onChange={(e) => setAllowAiCallAnswering(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <PhoneIncoming className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                <span>Allow AI Assistant to Answer Calls Like a Phone</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Automatically connect your line, display incoming calls live, and let AI speak when you cannot pick up.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-[#B7F34A] transition-colors">
            <input
              type="checkbox"
              checked={allowPhoneAlerts}
              onChange={(e) => setAllowPhoneAlerts(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                <span>Allow Live Ring &amp; Message Alerts</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Show browser/phone notifications whenever an incoming call or caller note arrives.
              </p>
            </div>
          </label>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-2.5">
            <a
              href="/settings"
              className="text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline"
            >
              Manage in Settings →
            </a>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Later
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2.5 rounded-xl text-xs font-extrabold text-[#090B0A] bg-[#B7F34A] hover:brightness-95 shadow-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isSaving ? "Activating..." : "Allow & Use Like Phone"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
