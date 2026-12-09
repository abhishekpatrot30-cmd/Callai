"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  Users,
  Plus,
  Phone,
  PhoneCall,
  Bot,
  ArrowRight,
  Search,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { api } from "@/lib/api";

interface QuickContactsCardProps {
  contacts: any[];
  userEmail?: string | null;
  userPhone?: string | null;
  isLoading?: boolean;
  onAddContact: (prefill?: { email?: string; name?: string }) => void;
  onRefreshContacts: () => Promise<void>;
}

function isSameLast10(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const da = a.replace(/\D/g, "").slice(-10);
  const db = b.replace(/\D/g, "").slice(-10);
  return Boolean(da && db && da === db);
}

export default function QuickContactsCard({
  contacts,
  userPhone,
  isLoading = false,
  onAddContact,
  onRefreshContacts,
}: QuickContactsCardProps) {
  const reduceMotion = useReducedMotion();
  const [searchTerm, setSearchTerm] = useState("");
  const [callingId, setCallingId] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const filteredContacts = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return contacts;
    return contacts.filter((c) => {
      const hay = `${c.name || ""} ${c.phone || ""}`.toLowerCase();
      return hay.includes(query);
    });
  }, [contacts, searchTerm]);

  const handleQuickDial = async (contact: any) => {
    setCallingId(contact.id);
    setFeedback(null);
    try {
      const res = await api.dialCallNow({
        contact_id: contact.id,
        language: contact.preferred_language || "en",
        consent_confirmed: true,
        consent_channel: "dashboard_quick_dial",
      });
      setFeedback({
        type: "ok",
        text: `Calling ${contact.name} (${contact.phone}) via AI — Status: ${res?.status || "INITIATED"}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: "err",
        text: err?.message || `Could not place call to ${contact.name}.`,
      });
    } finally {
      setCallingId(null);
    }
  };

  const handleToggleAiSpeak = async (contact: any) => {
    setTogglingId(contact.id);
    setFeedback(null);
    const nextMode = contact.inbound_handling === "ai_speak" ? "default" : "ai_speak";
    try {
      await api.updateContact(contact.id, { inbound_handling: nextMode });
      await onRefreshContacts();
      setFeedback({
        type: "ok",
        text:
          nextMode === "ai_speak"
            ? `AI Speak enabled for ${contact.name} (${contact.phone}).`
            : `AI Speak reset to default rule for ${contact.name}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: "err",
        text: err?.message || "Failed to update contact AI Speak setting.",
      });
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <motion.section
      id="quick-contacts"
      initial={reduceMotion ? undefined : { opacity: 0, y: 14 }}
      animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: 0.14 }}
      className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4 scroll-mt-20"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
              Saved Contacts ({contacts.length})
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              Save a person&apos;s name &amp; number like your phone contacts
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onAddContact()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-[#B7F34A] hover:bg-[#A6E538] text-[#090B0A] transition-colors shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Contact</span>
          </button>

          <Link
            href="/contacts"
            className="inline-flex items-center gap-1 text-xs font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline px-2 py-1"
          >
            <span>All Contacts</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-2.5" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search contacts by name or number..."
          className="w-full pl-8 pr-3 py-2 rounded-xl text-xs border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] placeholder-[#A0A69D] outline-none focus:border-[#B7F34A]"
        />
      </div>

      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center gap-2 border ${
            feedback.type === "ok"
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
              : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-[#EEF2EA] dark:bg-[#111411] animate-pulse" />
          ))}
        </div>
      ) : filteredContacts.length === 0 ? (
        <div className="py-7 px-4 text-center space-y-2.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-dashed border-[#DCE4D5] dark:border-[#262C26]">
          <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
            {searchTerm ? `No contacts matched "${searchTerm}"` : "No contacts saved yet"}
          </p>
          <button
            type="button"
            onClick={() => onAddContact()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-[#B7F34A] hover:bg-[#A6E538] text-[#090B0A] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Contact</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filteredContacts.slice(0, 8).map((c: any) => (
            <div
              key={c.id}
              className="px-3.5 py-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-between gap-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#B7F34A]/25 text-[#2E4606] dark:text-[#B7F34A] font-extrabold text-xs flex items-center justify-center shrink-0">
                  {(c.name || "C").charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate">
                    {c.name}
                  </p>
                  <p className="text-[11px] font-mono text-[#566156] dark:text-[#A0A69D] flex items-center gap-1">
                    <Phone className="w-3 h-3 text-[#65a30d] dark:text-[#B7F34A]" />
                    <span>{c.phone}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggleAiSpeak(c)}
                  disabled={togglingId === c.id}
                  title="Toggle AI Speaks automatically for incoming calls from this number"
                  className={`px-2 py-1 rounded-lg text-[10px] font-bold border inline-flex items-center gap-1 transition-colors ${
                    c.inbound_handling === "ai_speak"
                      ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]"
                      : "bg-white dark:bg-[#191D19] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
                  }`}
                >
                  <Bot className="w-3 h-3" />
                  <span>{c.inbound_handling === "ai_speak" ? "AI On" : "AI"}</span>
                </button>

                {isSameLast10(c.phone, userPhone) ? (
                  <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    Your Line
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleQuickDial(c)}
                    disabled={callingId === c.id}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] hover:opacity-90 inline-flex items-center gap-1 disabled:opacity-60"
                  >
                    {callingId === c.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <PhoneCall className="w-3 h-3" />
                    )}
                    <span>Call</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </motion.section>
  );
}
