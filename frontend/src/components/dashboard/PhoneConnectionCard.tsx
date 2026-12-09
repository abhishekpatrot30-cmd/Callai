"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  Phone,
  Smartphone,
  CheckCircle2,
  AlertCircle,
  Settings2,
  X,
  Loader2,
} from "lucide-react";
import type { InboundRoute } from "@/types/assistant";

interface PhoneConnectionCardProps {
  userPhone?: string | null;
  phoneVerified?: boolean;
  primaryRoute: InboundRoute | null;
  telephonyProvider: string;
  telephonyFromNumber?: string | null;
  openSignal?: number;
  onQuickLinkLine?: () => Promise<void>;
  onSaveRoute: (payload: {
    routeId?: string;
    phoneNumber: string;
    handoffPhoneNumber: string;
    answerMode: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY";
    ringTimeoutSeconds: number;
    voicemailEnabled: boolean;
  }) => Promise<void>;
}

export default function PhoneConnectionCard({
  userPhone,
  phoneVerified = false,
  primaryRoute,
  telephonyProvider,
  telephonyFromNumber,
  openSignal = 0,
  onQuickLinkLine,
  onSaveRoute,
}: PhoneConnectionCardProps) {
  const reduceMotion = useReducedMotion();
  const [setupOpen, setSetupOpen] = useState(false);
  const [phoneNum, setPhoneNum] = useState(primaryRoute?.phone_number || "");
  const [handoffNum, setHandoffNum] = useState(primaryRoute?.handoff_phone_number || userPhone || "");
  const [answerMode, setAnswerMode] = useState<"AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY">(
    (primaryRoute?.answer_mode as any) || "AI_AFTER_RING"
  );
  const [ringSec, setRingSec] = useState<number>(primaryRoute?.ring_timeout_seconds || 15);
  const [vmEnabled, setVmEnabled] = useState<boolean>(primaryRoute?.voicemail_enabled ?? true);
  const [isSaving, setIsSaving] = useState(false);
  const [isQuickLinking, setIsQuickLinking] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const isRouteConnected = Boolean(primaryRoute && primaryRoute.is_active);
  const providerDisplay = (telephonyProvider || "mock").toUpperCase();
  const suggestedDid =
    primaryRoute?.phone_number ||
    telephonyFromNumber ||
    (phoneVerified && userPhone ? userPhone : "");

  const openModal = React.useCallback(() => {
    setPhoneNum(suggestedDid);
    setHandoffNum(primaryRoute?.handoff_phone_number || userPhone || "");
    setAnswerMode((primaryRoute?.answer_mode as any) || "AI_AFTER_RING");
    setRingSec(primaryRoute?.ring_timeout_seconds || 15);
    setVmEnabled(primaryRoute?.voicemail_enabled ?? true);
    setErrMsg(null);
    setSetupOpen(true);
  }, [suggestedDid, primaryRoute, userPhone]);

  React.useEffect(() => {
    if (openSignal > 0) {
      openModal();
    }
  }, [openSignal, openModal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setIsSaving(true);
    try {
      await onSaveRoute({
        routeId: primaryRoute?.id,
        phoneNumber: phoneNum.trim(),
        handoffPhoneNumber: handoffNum.trim(),
        answerMode,
        ringTimeoutSeconds: ringSec,
        voicemailEnabled: vmEnabled,
      });
      setSetupOpen(false);
    } catch (err: any) {
      setErrMsg(err?.message || "Could not save phone connection.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <motion.section
      id="phone-connection"
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: reduceMotion ? 0 : 0.14 }}
      className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4 scroll-mt-20"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#EEF2EA] dark:bg-[#111411] text-[#172017] dark:text-[#B7F34A] flex items-center justify-center">
            <Phone className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              Phone Number Connection
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              SIM forwarding & dedicated CallMate number
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
            isRouteConnected
              ? "bg-[#B7F34A]/20 text-[#2E4606] border-[#9BD62F] dark:bg-[#B7F34A]/15 dark:text-[#B7F34A] dark:border-[#B7F34A]/40"
              : "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300"
          }`}
        >
          {isRouteConnected ? (
            <>
              <span className="relative flex h-2 w-2 mr-0.5" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Connected</span>
            </>
          ) : (
            <>
              <AlertCircle className="w-3.5 h-3.5" />
              <span>Not Connected</span>
            </>
          )}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#A0A69D] flex items-center gap-1">
            <Smartphone className="w-3 h-3" /> Existing SIM Number
          </span>
          <p className="font-mono font-bold text-[#172017] dark:text-[#F5F7F2]">
            {userPhone || "Not added"}
          </p>
          <p className="text-[10px] text-[#566156] dark:text-[#A0A69D]">
            {userPhone
              ? phoneVerified
                ? "Verified SIM number"
                : "Unverified — verify in Profile"
              : "Add your mobile number"}
          </p>
        </div>

        <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#A0A69D]">
            Dedicated CallMate Number
          </span>
          <p className="font-mono font-bold text-[#172017] dark:text-[#F5F7F2]">
            {primaryRoute?.phone_number || "Not configured"}
          </p>
          <p className="text-[10px] text-[#566156] dark:text-[#A0A69D]">
            Provider: {providerDisplay} •{" "}
            {primaryRoute?.handoff_phone_number
              ? `Forwarding to ${primaryRoute.handoff_phone_number}`
              : "No SIM handoff set"}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {!primaryRoute && ((phoneVerified && userPhone) || telephonyFromNumber) && onQuickLinkLine && (
          <button
            type="button"
            disabled={isQuickLinking}
            onClick={async () => {
              setErrMsg(null);
              setIsQuickLinking(true);
              try {
                await onQuickLinkLine();
              } catch (err: any) {
                setErrMsg(err?.message || "Could not quick-link inbound line.");
                openModal();
              } finally {
                setIsQuickLinking(false);
              }
            }}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all active:scale-95 disabled:opacity-50"
          >
            {isQuickLinking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            <span>{isQuickLinking ? "Linking..." : "One-Click Activate Line"}</span>
          </button>
        )}
        <button
          type="button"
          onClick={openModal}
          className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-extrabold bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] hover:opacity-90 transition-all active:scale-95"
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>{primaryRoute ? "Manage Phone Setup" : "Setup Phone Connection"}</span>
        </button>
        <Link
          href="/call-manager?tab=numbers"
          className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3.5 rounded-xl text-xs font-bold border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors"
        >
          <span>SIM Forwarding</span>
        </Link>
      </div>

      {/* Setup Modal */}
      {setupOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                Phone Connection Setup
              </h4>
              <button
                type="button"
                onClick={() => setSetupOpen(false)}
                className="p-1.5 rounded-lg text-[#566156] dark:text-[#A0A69D] hover:bg-[#EEF2EA] dark:hover:bg-[#111411]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errMsg && (
              <p className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
                {errMsg}
              </p>
            )}

            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#566156] dark:text-[#A0A69D] mb-1">
                  Dedicated CallMate Number (DID)
                </label>
                <input
                  type="tel"
                  required
                  disabled={Boolean(primaryRoute)}
                  value={phoneNum}
                  onChange={(e) => setPhoneNum(e.target.value)}
                  placeholder="+918040001234"
                  className="w-full px-3.5 py-2 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#566156] dark:text-[#A0A69D] mb-1">
                  Your Personal SIM Number (Forwarding / Handoff)
                </label>
                <input
                  type="tel"
                  value={handoffNum}
                  onChange={(e) => setHandoffNum(e.target.value)}
                  placeholder="+919876543210"
                  className="w-full px-3.5 py-2 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#566156] dark:text-[#A0A69D] mb-1">
                    Answer Mode
                  </label>
                  <select
                    value={answerMode}
                    onChange={(e) => setAnswerMode(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]"
                  >
                    <option value="AI_AFTER_RING">AI After Ring Timeout</option>
                    <option value="ALWAYS_AI">Always AI Answers</option>
                    <option value="VOICEMAIL_ONLY">Voicemail Only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#566156] dark:text-[#A0A69D] mb-1">
                    Ring Timeout (sec)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={ringSec}
                    onChange={(e) => setRingSec(Number(e.target.value) || 15)}
                    className="w-full px-3 py-2 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#172017] dark:text-[#F5F7F2] pt-1">
                <input
                  type="checkbox"
                  checked={vmEnabled}
                  onChange={(e) => setVmEnabled(e.target.checked)}
                  className="rounded border-[#DCE4D5]"
                />
                <span>Record caller voicemail if unattended</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSetupOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-[#566156] dark:text-[#A0A69D]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#B7F34A] text-[#090B0A]"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save Connection</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </motion.section>
  );
}
