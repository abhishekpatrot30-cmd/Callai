"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  Users,
  Plus,
  Mail,
  Phone,
  PhoneCall,
  Bot,
  ArrowRight,
  Search,
  Sparkles,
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
  userEmail,
  userPhone,
  isLoading = false,
  onAddContact,
  onRefreshContacts,
}: QuickContactsCardProps) {
  const reduceMotion = useReducedMotion();
  const [emailFilter, setEmailFilter] = useState("");
  const [callingId, setCallingId] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const groupedByEmail = useMemo(() => {
    const query = emailFilter.trim().toLowerCase();
    const groups = new Map<
      string,
      {
        emailKey: string;
        emailLabel: string;
        isOwnEmail: boolean;
        items: any[];
      }
    >();

    for (const c of contacts) {
      const cleanEmail = (c.email || "").trim().toLowerCase();
      if (query) {
        const hay = `${cleanEmail} ${c.name || ""} ${c.phone || ""}`.toLowerCase();
        if (!hay.includes(query)) continue;
      }
      const key = cleanEmail || "__no_email__";
      const isOwn = Boolean(userEmail && cleanEmail === userEmail.trim().toLowerCase());
      if (!groups.has(key)) {
        groups.set(key, {
          emailKey: key,
          emailLabel: cleanEmail || "No Email Linked",
          isOwnEmail: isOwn,
          items: [],
        });
      }
      groups.get(key)!.items.push(c);
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (a.isOwnEmail !== b.isOwnEmail) return a.isOwnEmail ? -1 : 1;
      if (a.emailKey === "__no_email__" && b.emailKey !== "__no_email__") return 1;
      if (b.emailKey === "__no_email__" && a.emailKey !== "__no_email__") return -1;
      return b.items.length - a.items.length;
    });
  }, [contacts, emailFilter, userEmail]);

  const ownEmailContacts = useMemo(() => {
    if (!userEmail) return [];
    const target = userEmail.trim().toLowerCase();
    return contacts.filter((c) => (c.email || "").trim().toLowerCase() === target);
  }, [contacts, userEmail]);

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
              Contacts & Email-Linked Numbers
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              Store multiple phone numbers under a single email and manage instant AI calls ({contacts.length} total)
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

      {/* Email Filter + Quick Logged-in Email Auto-Display Pill */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-2.5" />
          <input
            type="text"
            value={emailFilter}
            onChange={(e) => setEmailFilter(e.target.value)}
            placeholder="Filter by email, name, or phone to auto-display linked numbers..."
            className="w-full pl-8 pr-3 py-2 rounded-xl text-xs border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] placeholder-[#A0A69D] outline-none focus:border-[#B7F34A]"
          />
        </div>

        {userEmail && (
          <button
            type="button"
            onClick={() =>
              setEmailFilter((prev) =>
                prev.trim().toLowerCase() === userEmail.toLowerCase() ? "" : userEmail
              )
            }
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold border transition-all shrink-0 ${
              emailFilter.trim().toLowerCase() === userEmail.toLowerCase()
                ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]"
                : "bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60"
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>
              My Email ({ownEmailContacts.length})
            </span>
          </button>
        )}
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
            <div key={i} className="h-28 rounded-2xl bg-[#EEF2EA] dark:bg-[#111411] animate-pulse" />
          ))}
        </div>
      ) : groupedByEmail.length === 0 ? (
        <div className="py-8 px-4 text-center space-y-2.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-dashed border-[#DCE4D5] dark:border-[#262C26]">
          <Sparkles className="w-6 h-6 text-[#65a30d] dark:text-[#B7F34A] mx-auto" />
          <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
            {emailFilter
              ? `No saved contacts found matching "${emailFilter}"`
              : "No contacts saved yet"}
          </p>
          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
            Add a contact and save multiple phone numbers under one email for instant AI dialing & auto-display.
          </p>
          <button
            type="button"
            onClick={() =>
              onAddContact(emailFilter.includes("@") ? { email: emailFilter.trim() } : undefined)
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-[#B7F34A] hover:bg-[#A6E538] text-[#090B0A] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add First Contact</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {groupedByEmail.slice(0, 6).map((group, idx) => (
            <motion.div
              key={group.emailKey}
              initial={reduceMotion ? undefined : { opacity: 0, y: 10 }}
              animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: idx * 0.04 }}
              whileHover={reduceMotion ? undefined : { y: -2 }}
              className={`p-4 rounded-2xl border space-y-3 transition-colors ${
                group.isOwnEmail
                  ? "bg-[#B7F34A]/8 border-[#9BD62F]/70 dark:bg-[#B7F34A]/5 dark:border-[#B7F34A]/40"
                  : "bg-[#F6F8F4] dark:bg-[#111411] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/50"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-center shrink-0">
                    <Mail className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2] truncate">
                      {group.emailLabel}
                    </p>
                    <p className="text-[10px] text-[#566156] dark:text-[#A0A69D]">
                      {group.items.length} phone number{group.items.length === 1 ? "" : "s"} linked
                      {group.isOwnEmail ? " • Logged-in Email" : ""}
                    </p>
                  </div>
                </div>

                {group.emailKey !== "__no_email__" && (
                  <button
                    type="button"
                    onClick={() =>
                      onAddContact({
                        email: group.emailLabel,
                        name: group.items[0]?.name || "",
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A] text-[#172017] dark:text-[#F5F7F2] shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add #</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {group.items.map((c: any) => (
                  <div
                    key={c.id}
                    className="px-3 py-2 rounded-xl bg-white dark:bg-[#191D19] border border-[#DCE4D5]/80 dark:border-[#262C26] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2] truncate">
                        {c.name}
                      </p>
                      <p className="text-[11px] font-mono text-[#566156] dark:text-[#A0A69D] flex items-center gap-1">
                        <Phone className="w-3 h-3 text-[#65a30d] dark:text-[#B7F34A]" />
                        <span>{c.phone}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleAiSpeak(c)}
                        disabled={togglingId === c.id}
                        title="Toggle AI Speaks automatically for inbound calls from this number"
                        className={`px-2 py-1 rounded-lg text-[10px] font-bold border inline-flex items-center gap-1 transition-colors ${
                          c.inbound_handling === "ai_speak"
                            ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]"
                            : "bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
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
            </motion.div>
          ))}
        </div>
      )}
    </motion.section>
  );
}
