"use client";

import React, { useEffect, useState } from "react";
import { PhoneIncoming, Plus, Trash2, AlertCircle, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";
import type { InboundRoute } from "@/types/assistant";

export default function InboundRouteCard() {
  const [routes, setRoutes] = useState<InboundRoute[]>([]);
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState<"en" | "hi" | "kn">("en");
  const [greetingEn, setGreetingEn] = useState("");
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
      });
      setRoutes((prev) => [created, ...prev]);
      setPhone("");
      setGreetingEn("");
      setStatusMsg({ type: "success", text: `Inbound route saved for ${created.phone_number}.` });
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Could not add inbound route." });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteInboundRoute(id);
      setRoutes((prev) => prev.filter((r) => r.id !== id));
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
            Inbound Call Answering (Twilio Voice DID)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Map your voice-capable Twilio DID to answer callers via{" "}
            <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
              /api/v1/webhooks/telephony/inbound
            </code>
            .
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

      <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <input
          type="text"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+918040001122"
          className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
        />
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value as "en" | "hi" | "kn")}
          className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
        >
          <option value="en">English Greeting</option>
          <option value="hi">Hindi Greeting</option>
          <option value="kn">Kannada Greeting</option>
        </select>
        <input
          type="text"
          value={greetingEn}
          onChange={(e) => setGreetingEn(e.target.value)}
          placeholder="Optional custom EN greeting..."
          className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
        />
        <button
          type="submit"
          disabled={isSaving || !phone.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{isSaving ? "Saving..." : "Add DID Route"}</span>
        </button>
      </form>

      {routes.length > 0 && (
        <div className="space-y-2 pt-2">
          {routes.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-xs"
            >
              <div>
                <span className="font-bold text-slate-900 dark:text-white">{r.phone_number}</span>
                <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] uppercase bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
                  {r.language}
                </span>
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
