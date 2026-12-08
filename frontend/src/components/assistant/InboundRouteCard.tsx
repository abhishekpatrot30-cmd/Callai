"use client";

import React, { useEffect, useState } from "react";
import { PhoneIncoming, Plus, Trash2, AlertCircle, CheckCircle2, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import type { SupportedLanguageCode } from "@/lib/languages";
import type { InboundRoute } from "@/types/assistant";

export default function InboundRouteCard({ onRoutesChanged }: { onRoutesChanged?: () => void }) {
  const [routes, setRoutes] = useState<InboundRoute[]>([]);
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState<SupportedLanguageCode>("en");
  const [greetingEn, setGreetingEn] = useState("");
  const [handoffPhone, setHandoffPhone] = useState("");
  const [answerMode, setAnswerMode] = useState<"AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY">("AI_AFTER_RING");
  const [ringTimeoutSeconds, setRingTimeoutSeconds] = useState(15);
  const [voicemailEnabled, setVoicemailEnabled] = useState(true);
  const [enableRecording, setEnableRecording] = useState(false);
  const [aiDisclosureEnabled, setAiDisclosureEnabled] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadRoutes = async () => {
    try {
      const list = await api.listInboundRoutes();
      setRoutes(list);
    } catch {
      // Handled gracefully
    }
  };

  useEffect(() => {
    loadRoutes();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) return;
    setIsSaving(true);
    setStatusMsg(null);
    try {
      const created = await api.createInboundRoute({
        phone_number: phone.trim(),
        language,
        greeting_en: greetingEn.trim() || undefined,
        handoff_phone_number: handoffPhone.trim() || undefined,
        answer_mode: answerMode,
        ring_timeout_seconds: ringTimeoutSeconds,
        voicemail_enabled: voicemailEnabled,
        enable_recording: enableRecording,
        ai_disclosure_enabled: aiDisclosureEnabled,
      });
      setRoutes((prev) => [created, ...prev]);
      setPhone("");
      setGreetingEn("");
      setHandoffPhone("");
      setStatusMsg({ type: "success", text: `Inbound route saved for ${created.phone_number}.` });
      onRoutesChanged?.();
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Could not add inbound route." });
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleDisclosureOrRecording = async (
    route: InboundRoute,
    patch: {
      ai_disclosure_enabled?: boolean;
      enable_recording?: boolean;
      voicemail_enabled?: boolean;
      answer_mode?: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY";
    }
  ) => {
    try {
      const updated = await api.updateInboundRoute(route.id, patch);
      setRoutes((prev) => prev.map((r) => (r.id === route.id ? updated : r)));
      onRoutesChanged?.();
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Failed to update inbound route." });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteInboundRoute(id);
      setRoutes((prev) => prev.filter((r) => r.id !== id));
      onRoutesChanged?.();
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Failed to delete inbound route." });
    }
  };

  return (
    <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
        <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 flex items-center justify-center">
          <PhoneIncoming className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Inbound Call Answering & Human Handoff (Twilio Voice DID)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Map your voice-capable Twilio DID via{" "}
            <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
              /api/v1/webhooks/telephony/inbound
            </code>{" "}
            with optional human transfer (`Press 0` or ask for an owner/agent).
          </p>
        </div>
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

      <form onSubmit={handleAdd} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Twilio DID (+918040001122)"
            className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          />
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as SupportedLanguageCode)}
            className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            <option value="en">English Greeting</option>
            <option value="hi">Hindi Greeting</option>
            <option value="kn">Kannada Greeting</option>
            <option value="ta">Tamil Greeting</option>
            <option value="te">Telugu Greeting</option>
            <option value="ml">Malayalam Greeting</option>
            <option value="mr">Marathi Greeting</option>
          </select>
          <input
            type="text"
            value={handoffPhone}
            onChange={(e) => setHandoffPhone(e.target.value)}
            placeholder="Human handoff phone (+91...)"
            className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          />
          <input
            type="text"
            value={greetingEn}
            onChange={(e) => setGreetingEn(e.target.value)}
            placeholder="Optional custom EN greeting..."
            className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <select
            value={answerMode}
            onChange={(e) => setAnswerMode(e.target.value as "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY")}
            aria-label="Unanswered incoming call handling"
            className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            <option value="AI_AFTER_RING">Ring Me First → Auto AI Pickup if Unanswered</option>
            <option value="ALWAYS_AI">AI Answers Immediately</option>
            <option value="VOICEMAIL_ONLY">Direct Voicemail Recording</option>
          </select>
          <select
            value={ringTimeoutSeconds}
            onChange={(e) => setRingTimeoutSeconds(Number(e.target.value))}
            disabled={answerMode !== "AI_AFTER_RING"}
            aria-label="Ring delay before AI pickup"
            className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-50"
          >
            <option value={10}>AI picks up after 10s ring</option>
            <option value={15}>AI picks up after 15s ring</option>
            <option value={20}>AI picks up after 20s ring</option>
            <option value={30}>AI picks up after 30s ring</option>
          </select>
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={voicemailEnabled}
              onChange={(e) => setVoicemailEnabled(e.target.checked)}
              className="rounded text-brand-600"
            />
            <span>Save Voicemail Recording When Unanswered</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={aiDisclosureEnabled}
                onChange={(e) => setAiDisclosureEnabled(e.target.checked)}
                className="rounded text-brand-600"
              />
              <span>Disclose AI Assistant Identity</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableRecording}
                onChange={(e) => setEnableRecording(e.target.checked)}
                className="rounded text-brand-600"
              />
              <span>Include Call Recording Disclosure</span>
            </label>
          </div>
          <button
            type="submit"
            disabled={isSaving || !phone.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isSaving ? "Saving..." : "Add DID Route"}</span>
          </button>
        </div>
      </form>

      {routes.length > 0 && (
        <div className="space-y-2 pt-2">
          {routes.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-900 dark:text-white">{r.phone_number}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] uppercase bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                    {r.language}
                  </span>
                  {r.handoff_phone_number && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                      Handoff: {r.handoff_phone_number}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 font-semibold">
                    {r.answer_mode === "VOICEMAIL_ONLY"
                      ? "Voicemail Only"
                      : r.answer_mode === "ALWAYS_AI"
                      ? "AI Auto-Answer"
                      : `AI Pickup (${r.ring_timeout_seconds ?? 15}s ring)`}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleDisclosureOrRecording(r, {
                        voicemail_enabled: !(r.voicemail_enabled ?? true),
                      })
                    }
                    className="hover:text-brand-600"
                  >
                    Voicemail: {(r.voicemail_enabled ?? true) ? "On" : "Off"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleDisclosureOrRecording(r, {
                        ai_disclosure_enabled: !r.ai_disclosure_enabled,
                      })
                    }
                    className="inline-flex items-center gap-1 hover:text-brand-600"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    <span>AI Disclosure: {r.ai_disclosure_enabled ? "On" : "Off"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleDisclosureOrRecording(r, {
                        enable_recording: !r.enable_recording,
                      })
                    }
                    className="hover:text-brand-600"
                  >
                    Recording Notice: {r.enable_recording ? "On" : "Off"}
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(r.id)}
                className="p-1.5 text-slate-400 hover:text-rose-600"
                aria-label="Delete inbound route"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
