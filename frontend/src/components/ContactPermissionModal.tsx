"use client";

import React, { useState, useEffect } from "react";
import {
  ShieldCheck,
  Users,
  UserCheck,
  PhoneIncoming,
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
  title = "Allow Contact & AI Assistant Settings",
}: ContactPermissionModalProps) {
  const { user, updateUser } = useAuth();

  const [allowContactsAccess, setAllowContactsAccess] = useState(true);
  const [allowProfileSharing, setAllowProfileSharing] = useState(true);
  const [allowAiCallAnswering, setAllowAiCallAnswering] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && user) {
      setAllowContactsAccess(true);
      setAllowProfileSharing(
        typeof user.allow_profile_sharing === "boolean" ? user.allow_profile_sharing : true
      );
      setAllowAiCallAnswering(true);
      setErrorMsg(null);
    }
  }, [isOpen, user]);

  if (!isOpen) return null;

  const handleAllow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allowContactsAccess) {
      setErrorMsg("Please allow Contact Directory Access to add or share contacts.");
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
      <div className="glass-card max-w-lg w-full rounded-3xl border border-slate-200 dark:border-slate-800 shadow-glow bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">{title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Grant permission to store contacts, share settings, and let AI answer missed calls.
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

        <form onSubmit={handleAllow} className="p-6 space-y-3.5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-brand-400 transition-colors">
            <input
              type="checkbox"
              checked={allowContactsAccess}
              onChange={(e) => setAllowContactsAccess(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-brand-600 shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-brand-500" />
                <span>Allow Contacts Access &amp; List Sharing</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Save or share your full contact list so CallMate recognizes callers by name and language.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-brand-400 transition-colors">
            <input
              type="checkbox"
              checked={allowProfileSharing}
              onChange={(e) => setAllowProfileSharing(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-brand-600 shrink-0"
            />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-brand-500" />
                <span>Allow Personal Info &amp; Account Settings Sharing</span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Link saved phone numbers to your email profile and share availability status securely.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 cursor-pointer hover:border-brand-400 transition-colors">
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
                Display incoming calls live on the website and let your AI Assistant pick up &amp; talk when you don&apos;t answer.
              </p>
            </div>
          </label>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-2.5">
            <a
              href="/settings"
              className="text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline"
            >
              Open Full Settings Page →
            </a>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow flex items-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isSaving ? "Saving Permissions..." : "Allow Settings & Continue"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
