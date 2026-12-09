"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Phone,
  Smartphone,
  Server,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Loader2,
  ArrowUpRight,
  Save,
  Wifi,
} from "lucide-react";
import type {
  ForwardingCondition,
  PhoneNumberBundle,
  SimPhoneConfig,
} from "@/types/call-manager";

interface PhoneNumberManagerProps {
  bundle: PhoneNumberBundle;
  onSaveSim: (sim: SimPhoneConfig) => Promise<void>;
  onTestConnection: (
    sim: SimPhoneConfig
  ) => Promise<{ ok: boolean; status: SimPhoneConfig["testStatus"]; message: string }>;
}

const FORWARDING_OPTIONS: {
  value: ForwardingCondition;
  label: string;
  gsmPrefix: string;
  desc: string;
}[] = [
  {
    value: "when_busy",
    label: "When Busy (*67*)",
    gsmPrefix: "*67*",
    desc: "Forwards only when you reject or are on another call",
  },
  {
    value: "when_unanswered",
    label: "When Unanswered (*61*)",
    gsmPrefix: "*61*",
    desc: "Forwards after ringing if you do not pick up",
  },
  {
    value: "when_unreachable",
    label: "When Unreachable (*62*)",
    gsmPrefix: "*62*",
    desc: "Forwards when phone is switched off or out of network",
  },
  {
    value: "all_calls",
    label: "Forward All Calls (*21*)",
    gsmPrefix: "*21*",
    desc: "Always sends incoming calls directly to CallMate AI",
  },
];

export default function PhoneNumberManager({
  bundle,
  onSaveSim,
  onTestConnection,
}: PhoneNumberManagerProps) {
  const [simDraft, setSimDraft] = useState<SimPhoneConfig>(bundle.sim);
  const [savingSim, setSavingSim] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setSimDraft(bundle.sim);
  }, [bundle]);

  const dedicatedNumber =
    bundle.dedicatedRoute?.phone_number || bundle.telephonyFromNumber || "";
  const dedicatedActive = Boolean(bundle.dedicatedRoute && bundle.dedicatedRoute.is_active);
  const targetForwardingNumber = (simDraft.destinationNumber || dedicatedNumber).trim();

  const selectedConditionMeta =
    FORWARDING_OPTIONS.find((f) => f.value === simDraft.forwardingCondition) ||
    FORWARDING_OPTIONS[0];

  const dialerCode = targetForwardingNumber
    ? `${selectedConditionMeta.gsmPrefix}${targetForwardingNumber.replace(/\s+/g, "")}#`
    : `${selectedConditionMeta.gsmPrefix}<CallMateNumber>#`;

  const simVerified =
    dedicatedActive &&
    simDraft.forwardingConfigured &&
    Boolean(simDraft.mobileNumber.trim()) &&
    simDraft.testStatus === "verified";

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(dialerCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleSaveSim = async () => {
    if (!simDraft.mobileNumber.trim()) {
      setFeedback({ ok: false, text: "Please enter your existing SIM mobile number." });
      return;
    }
    setSavingSim(true);
    setFeedback(null);
    try {
      await onSaveSim(simDraft);
      setFeedback({ ok: true, text: "SIM forwarding preferences saved." });
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: err?.response?.data?.detail || err?.message || "Failed to save SIM preferences.",
      });
    } finally {
      setSavingSim(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await onTestConnection(simDraft);
      setSimDraft((prev) => ({
        ...prev,
        testStatus: res.status,
        lastTestedAt: new Date().toISOString(),
        testDetail: res.message,
      }));
      setFeedback({ ok: res.ok, text: res.message });
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: err?.message || "Connection verification could not complete.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section id="my-phone-numbers" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
            <Phone className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              My Phone Numbers
            </h2>
            <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
              Connect your existing SIM via conditional forwarding and manage your dedicated CallMate number
            </p>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 px-4 py-3 rounded-2xl text-xs font-semibold border ${
            feedback.ok
              ? "bg-[#B7F34A]/15 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/50"
              : "bg-amber-500/10 text-amber-800 dark:text-amber-200 border-amber-500/30"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* A. Existing SIM Number */}
        <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#EEF2EA] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                  Option A • Personal SIM
                </span>
                <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                  Existing SIM Number
                </h3>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                simVerified
                  ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/60"
                  : simDraft.forwardingConfigured
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30"
                  : "bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  simVerified
                    ? "bg-[#65a30d] dark:bg-[#B7F34A]"
                    : simDraft.forwardingConfigured
                    ? "bg-amber-500"
                    : "bg-[#9AA396]"
                }`}
              />
              {simVerified
                ? "Verified Active"
                : simDraft.forwardingConfigured
                ? "Pending Carrier Verification"
                : "Not Connected"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
                Your Mobile Number
              </label>
              <input
                type="tel"
                value={simDraft.mobileNumber}
                onChange={(e) => setSimDraft({ ...simDraft, mobileNumber: e.target.value })}
                placeholder="+91 98XXXXXXXX"
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
                Carrier / Operator
              </label>
              <input
                type="text"
                value={simDraft.carrierName}
                onChange={(e) => setSimDraft({ ...simDraft, carrierName: e.target.value })}
                placeholder="Jio, Airtel, Vi, Verizon..."
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
              Conditional Forwarding Mode
            </label>
            <select
              value={simDraft.forwardingCondition}
              onChange={(e) =>
                setSimDraft({
                  ...simDraft,
                  forwardingCondition: e.target.value as ForwardingCondition,
                })
              }
              className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
            >
              {FORWARDING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[#566156] dark:text-[#A0A69D]">
              {selectedConditionMeta.desc}
            </p>
          </div>

          {/* Setup instructions box */}
          <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                SIM Setup Instructions
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline cursor-pointer"
              >
                {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCode ? "Copied" : "Copy Dial Code"}</span>
              </button>
            </div>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              1. Dial <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono font-bold text-[#172017] dark:text-[#F5F7F2]">{dialerCode}</code> from your phone dialer (or disable anytime with <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">##002#</code>).
            </p>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              2. Check the box below after enabling forwarding, then click <strong>Test Connection</strong>.
            </p>
            <label className="flex items-center gap-2 pt-1 text-xs font-bold text-[#172017] dark:text-[#F5F7F2] cursor-pointer">
              <input
                type="checkbox"
                checked={simDraft.forwardingConfigured}
                onChange={(e) =>
                  setSimDraft({ ...simDraft, forwardingConfigured: e.target.checked })
                }
                className="accent-[#84cc16] w-3.5 h-3.5"
              />
              <span>I enabled conditional call forwarding on my SIM</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleSaveSim}
              disabled={savingSim}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#EEF2EA] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60 transition-all cursor-pointer disabled:opacity-60"
            >
              {savingSim ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save SIM Config</span>
            </button>

            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all cursor-pointer disabled:opacity-60"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
              <span>Test Connection</span>
            </button>
          </div>
        </div>

        {/* B. Dedicated CallMate Number */}
        <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
                  <Server className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                    Option B • Virtual AI Line
                  </span>
                  <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                    Dedicated CallMate Number
                  </h3>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                  dedicatedActive
                    ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/60"
                    : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    dedicatedActive ? "bg-[#65a30d] dark:bg-[#B7F34A]" : "bg-rose-500"
                  }`}
                />
                {dedicatedActive ? "Backend Verified" : "Not Linked"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                  Dedicated Number
                </p>
                <p className="mt-1 text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2] font-mono">
                  {dedicatedNumber || "No number linked"}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                  Provider Name
                </p>
                <p className="mt-1 text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2] uppercase">
                  {bundle.telephonyProvider || "Not Configured"}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                  Number Verification
                </p>
                <p className="mt-1 text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
                  {bundle.dedicatedRoute
                    ? bundle.dedicatedRoute.is_active
                      ? "Verified & Active Route"
                      : "Linked (Paused)"
                    : "Requires Inbound Route Link"}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                  Incoming Call Status
                </p>
                <p className="mt-1 text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
                  {bundle.dedicatedRoute
                    ? `${bundle.dedicatedRoute.answer_mode || "ALWAYS_AI"}`
                    : "No Active Listener"}
                </p>
              </div>
            </div>

            <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
              Both your existing SIM forwarding number and your dedicated CallMate number route to the same account, call history, and AI rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE4D5] dark:border-[#262C26]">
            <span className="text-[11px] font-semibold text-[#566156] dark:text-[#A0A69D]">
              Status reflects live backend route records only
            </span>
            <Link
              href="/incoming-calls"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-[#090B0A] text-[#F5F7F2] dark:bg-[#F5F7F2] dark:text-[#090B0A] hover:opacity-90 transition-opacity"
            >
              <span>Manage Inbound Lines</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
