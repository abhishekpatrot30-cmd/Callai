"use client";

import React, { useEffect, useState } from "react";
import {
  X,
  Phone,
  Mail,
  User,
  Plus,
  AlertCircle,
  CheckCircle2,
  Loader2,
  PhoneCall,
  Smartphone,
  ChevronDown,
  ChevronUp,
  Search,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import type { ContactFormData } from "./ContactFormModal";

interface QuickAddContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  onContactAdded: () => void;
  initialData?: ContactFormData | null;
}

interface RegisteredNumberEntry {
  phone: string;
  name: string;
  preferred_language?: string;
  source?: string;
  already_saved?: boolean;
  contact_id?: number | null;
}

const COUNTRY_CODES = [
  { label: "+91 (IN)", value: "+91" },
  { label: "+1 (US/CA)", value: "+1" },
  { label: "+44 (UK)", value: "+44" },
  { label: "+971 (UAE)", value: "+971" },
  { label: "+65 (SG)", value: "+65" },
  { label: "+61 (AU)", value: "+61" },
];

const EMAIL_REGEX = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;

function normalizePhone(rawPhone: string, countryCode: string): { valid: boolean; formatted: string; error?: string } {
  const cleaned = rawPhone.trim().replace(/[\s\-\(\)]/g, "");
  if (!cleaned) return { valid: false, formatted: "", error: "Please enter a phone number." };
  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1);
    if (digits.length < 7 || digits.length > 15 || !/^\d+$/.test(digits)) {
      return { valid: false, formatted: "", error: "Enter a valid international phone number (7 to 15 digits)." };
    }
    return { valid: true, formatted: cleaned };
  }
  const digits = cleaned.replace(/^0+/, "");
  if (digits.length < 7 || digits.length > 15 || !/^\d+$/.test(digits)) {
    return { valid: false, formatted: "", error: "Enter a valid mobile number (7 to 15 digits)." };
  }
  return { valid: true, formatted: `${countryCode}${digits}` };
}

function isSameLast10(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const da = a.replace(/\D/g, "").slice(-10);
  const db = b.replace(/\D/g, "").slice(-10);
  return Boolean(da && db && da === db);
}

/**
 * Simple Email-First Add Contact modal:
 * Shows 1 Email option that automatically loads the complete list of registered numbers
 * and saved contacts linked to that email, plus compact Add New Number saving.
 */
export default function QuickAddContactModal({
  isOpen,
  onClose,
  onContactAdded,
  initialData,
}: QuickAddContactModalProps) {
  const { user } = useAuth();
  const [email, setEmail] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [registeredNumbers, setRegisteredNumbers] = useState<RegisteredNumberEntry[]>([]);
  const [sharedUserName, setSharedUserName] = useState<string | null>(null);
  const [lookupDoneEmail, setLookupDoneEmail] = useState<string | null>(null);

  const [showManualForm, setShowManualForm] = useState(false);
  const [contactName, setContactName] = useState("");
  const [countryCode, setCountryCode] = useState("+91");
  const [phone, setPhone] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [callingPhone, setCallingPhone] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState<string | null>(null);
  const [supportsDevicePicker, setSupportsDevicePicker] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setSupportsDevicePicker("contacts" in navigator && "ContactsManager" in window);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setStatusMsg(null);
    const initialEmail = (initialData?.email || user?.email || "").trim().toLowerCase();
    setEmail(initialEmail);
    const full =
      initialData?.name ||
      [initialData?.first_name, initialData?.last_name].filter(Boolean).join(" ") ||
      "";
    setContactName(full);
    setPhone(initialData?.phone || "");
    setCountryCode(initialData?.country_calling_code || "+91");
    setShowManualForm(Boolean(initialData?.phone));
    setRegisteredNumbers([]);
    setSharedUserName(null);
    setLookupDoneEmail(null);
  }, [isOpen, initialData, user?.email]);

  const fetchNumbersForEmail = async (targetEmail: string) => {
    const clean = targetEmail.trim().toLowerCase();
    if (!clean || !EMAIL_REGEX.test(clean)) {
      setRegisteredNumbers([]);
      setSharedUserName(null);
      setLookupDoneEmail(null);
      return;
    }
    setLookupLoading(true);
    try {
      const res = await api.findContactsByEmail(clean);
      const list: RegisteredNumberEntry[] = Array.isArray(res?.registered_numbers)
        ? res.registered_numbers
        : [
            ...(res?.shared_user?.phone
              ? [
                  {
                    phone: res.shared_user.phone,
                    name: res.shared_user.full_name,
                    preferred_language: res.shared_user.preferred_language || "en",
                    source: "registered_account",
                    already_saved: false,
                  },
                ]
              : []),
            ...((Array.isArray(res?.contacts) ? res.contacts : []).map((c: any) => ({
              phone: c.phone,
              name: c.name,
              preferred_language: c.preferred_language || "en",
              source: "saved_contact",
              already_saved: true,
              contact_id: c.id,
            })) as RegisteredNumberEntry[]),
          ];

      setRegisteredNumbers(list);
      setSharedUserName(res?.shared_user?.full_name || list[0]?.name || null);
      setLookupDoneEmail(clean);
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err?.message || "Could not load numbers for this email." });
    } finally {
      setLookupLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const clean = email.trim().toLowerCase();
    if (!clean || !EMAIL_REGEX.test(clean)) {
      setRegisteredNumbers([]);
      setSharedUserName(null);
      setLookupDoneEmail(null);
      return;
    }
    const timer = setTimeout(() => {
      void fetchNumbersForEmail(clean);
    }, 180);
    return () => clearTimeout(timer);
  }, [isOpen, email]);

  if (!isOpen) return null;

  const handleSaveEntryToContacts = async (entry: RegisteredNumberEntry) => {
    setSavingPhone(entry.phone);
    setStatusMsg(null);
    const trimmedName = (entry.name || sharedUserName || email.split("@")[0] || "Contact").trim();
    const parts = trimmedName.split(/\s+/);
    try {
      await api.createContact({
        first_name: parts[0] || trimmedName,
        last_name: parts.slice(1).join(" ") || undefined,
        name: trimmedName,
        phone: entry.phone,
        email: email.trim().toLowerCase() || null,
        preferred_language: entry.preferred_language || "en",
      });
      setStatusMsg({ type: "ok", text: `Saved ${trimmedName} (${entry.phone}) to your contacts.` });
      await fetchNumbersForEmail(email);
      onContactAdded();
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err?.message || "Could not save contact number." });
    } finally {
      setSavingPhone(null);
    }
  };

  const handleCallNumber = async (entry: RegisteredNumberEntry) => {
    setCallingPhone(entry.phone);
    setStatusMsg(null);
    try {
      let targetContactId = entry.contact_id || null;
      if (!targetContactId) {
        const trimmedName = (entry.name || sharedUserName || email.split("@")[0] || "Contact").trim();
        const parts = trimmedName.split(/\s+/);
        const created = await api.createContact({
          first_name: parts[0] || trimmedName,
          last_name: parts.slice(1).join(" ") || undefined,
          name: trimmedName,
          phone: entry.phone,
          email: email.trim().toLowerCase() || null,
          preferred_language: entry.preferred_language || "en",
        });
        targetContactId = created.id;
        await fetchNumbersForEmail(email);
        onContactAdded();
      }
      if (!targetContactId) {
        throw new Error("Could not resolve contact record for calling.");
      }
      const res = await api.dialCallNow({
        contact_id: targetContactId,
        language: entry.preferred_language || "en",
        consent_confirmed: true,
        consent_channel: "add_contact_email_list",
      });
      setStatusMsg({
        type: "ok",
        text: `Calling ${entry.name} (${entry.phone}) — Status: ${res?.status || "INITIATED"}.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err?.message || `Could not call ${entry.phone}.` });
    } finally {
      setCallingPhone(null);
    }
  };

  const handlePickFromPhone = async () => {
    try {
      const picked = await (navigator as any).contacts.select(["name", "tel", "email"], { multiple: true });
      if (!picked || picked.length === 0) return;
      const payload = picked
        .map((c: any, idx: number) => {
          const rawName = String(Array.isArray(c.name) ? c.name[0] : c.name || `Contact ${idx + 1}`).trim();
          const parts = rawName.split(/\s+/);
          const rawTel = String(Array.isArray(c.tel) ? c.tel[0] : c.tel || "").trim();
          const rawEmail = String(Array.isArray(c.email) ? c.email[0] : c.email || email || "").trim().toLowerCase();
          return {
            first_name: parts[0] || "Contact",
            last_name: parts.slice(1).join(" ") || undefined,
            name: rawName,
            phone: rawTel,
            email: EMAIL_REGEX.test(rawEmail) ? rawEmail : null,
            country_calling_code: "+91",
            preferred_language: "en",
          };
        })
        .filter((x: any) => x.phone);
      if (payload.length === 0) {
        setStatusMsg({ type: "err", text: "Selected phone contacts did not include a phone number." });
        return;
      }
      const res = await api.bulkImportContacts(payload);
      setStatusMsg({
        type: "ok",
        text: `Synced ${res?.imported_count ?? payload.length} contact(s) from your phone.`,
      });
      if (email && EMAIL_REGEX.test(email.trim())) {
        await fetchNumbersForEmail(email);
      }
      onContactAdded();
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        setStatusMsg({ type: "err", text: err?.message || "Could not read contacts from device." });
      }
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedName = contactName.trim();
    if (!trimmedName) {
      setStatusMsg({ type: "err", text: "Please enter a contact name." });
      return;
    }

    const primaryCheck = normalizePhone(phone, countryCode);
    if (!primaryCheck.valid) {
      setStatusMsg({ type: "err", text: primaryCheck.error || "Please enter a valid phone number." });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail && !EMAIL_REGEX.test(cleanEmail)) {
      setStatusMsg({ type: "err", text: "Please enter a valid email address." });
      return;
    }

    const parts = trimmedName.split(/\s+/);
    setIsSubmitting(true);
    setStatusMsg(null);
    try {
      await api.createContact({
        first_name: parts[0] || trimmedName,
        last_name: parts.slice(1).join(" ") || undefined,
        name: trimmedName,
        phone: primaryCheck.formatted,
        country_calling_code: countryCode,
        email: cleanEmail || null,
      });
      setPhone("");
      setContactName("");
      setStatusMsg({ type: "ok", text: `Saved ${trimmedName} (${primaryCheck.formatted}) under ${cleanEmail || "your account"}.` });
      if (cleanEmail) {
        await fetchNumbersForEmail(cleanEmail);
      }
      onContactAdded();
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err?.message || "Could not save contact." });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs">
      <div className="max-w-md w-full max-h-[92vh] flex flex-col rounded-3xl border border-[#DCE4D5] dark:border-[#262C26] bg-white dark:bg-[#191D19] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/25 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center">
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                Add Contact
              </h2>
              <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                Enter an email to view all registered numbers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add contact modal"
            className="p-2 rounded-xl text-[#566156] hover:bg-[#F6F8F4] dark:text-[#A0A69D] dark:hover:bg-[#111411]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {statusMsg && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                statusMsg.type === "ok"
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300"
              }`}
            >
              {statusMsg.type === "ok" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* Single Email Option */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="quick-contact-email"
                className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2]"
              >
                Email Address
              </label>
              {user?.email && email.trim().toLowerCase() !== user.email.toLowerCase() && (
                <button
                  type="button"
                  onClick={() => setEmail(user.email || "")}
                  className="text-[11px] font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
                >
                  Use My Email
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Mail className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-3" />
                <input
                  id="quick-contact-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@gmail.com"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl text-xs border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
                />
              </div>
              <button
                type="button"
                onClick={() => fetchNumbersForEmail(email)}
                disabled={lookupLoading || !EMAIL_REGEX.test(email.trim())}
                className="px-3.5 py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 disabled:opacity-50 inline-flex items-center gap-1 shrink-0"
              >
                {lookupLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>Load</span>
              </button>
            </div>
          </div>

          {/* Complete List of Registered Numbers in That Email */}
          <div className="rounded-2xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                Registered Numbers ({registeredNumbers.length})
              </p>
              {sharedUserName && (
                <span className="text-[11px] font-bold text-[#2E4606] dark:text-[#B7F34A] truncate max-w-[160px]">
                  {sharedUserName}
                </span>
              )}
            </div>

            {lookupLoading ? (
              <div className="py-5 flex items-center justify-center gap-2 text-xs text-[#566156] dark:text-[#A0A69D]">
                <Loader2 className="w-4 h-4 animate-spin text-[#B7F34A]" />
                <span>Loading registered numbers...</span>
              </div>
            ) : !lookupDoneEmail ? (
              <p className="py-3 text-center text-xs text-[#566156] dark:text-[#A0A69D]">
                Enter an email above to list all registered phone numbers.
              </p>
            ) : registeredNumbers.length === 0 ? (
              <p className="py-3 text-center text-xs text-[#566156] dark:text-[#A0A69D]">
                No registered numbers found for <span className="font-semibold">{lookupDoneEmail}</span> yet.
              </p>
            ) : (
              <div className="max-h-56 overflow-y-auto space-y-2 pr-0.5">
                {registeredNumbers.map((entry, idx) => {
                  const isOwnNumber = isSameLast10(entry.phone, user?.phone);
                  return (
                    <div
                      key={`${entry.phone}-${idx}`}
                      className="p-2.5 rounded-xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate">
                          {entry.name}
                        </p>
                        <p className="text-[11px] font-mono text-[#566156] dark:text-[#A0A69D] flex items-center gap-1">
                          <Phone className="w-3 h-3 text-[#65a30d] dark:text-[#B7F34A] shrink-0" />
                          <span className="truncate">{entry.phone}</span>
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!entry.already_saved && (
                          <button
                            type="button"
                            onClick={() => handleSaveEntryToContacts(entry)}
                            disabled={savingPhone === entry.phone}
                            className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border border-[#9BD62F] hover:bg-[#B7F34A]/35 disabled:opacity-50"
                          >
                            {savingPhone === entry.phone ? "Saving..." : "Save"}
                          </button>
                        )}
                        {isOwnNumber ? (
                          <span className="px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                            Your Line
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleCallNumber(entry)}
                            disabled={callingPhone === entry.phone}
                            className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] hover:opacity-90 inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            {callingPhone === entry.phone ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <PhoneCall className="w-3 h-3" />
                            )}
                            <span>Call</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Native Phone Book Picker when running on Android Mobile Chrome */}
          {supportsDevicePicker && (
            <button
              type="button"
              onClick={handlePickFromPhone}
              className="w-full py-2.5 px-3.5 rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] hover:border-[#B7F34A] text-xs font-bold text-[#172017] dark:text-[#F5F7F2] flex items-center justify-center gap-2 transition-colors"
            >
              <Smartphone className="w-4 h-4 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>Pick Directly from Phone Contacts</span>
            </button>
          )}

          {/* Optional Add New Number under Email */}
          <div className="border-t border-[#DCE4D5] dark:border-[#262C26] pt-3">
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-bold text-[#2E4606] dark:text-[#B7F34A]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                <span>Add New Number to This Email</span>
              </span>
              {showManualForm ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showManualForm && (
              <form onSubmit={handleSaveManual} className="mt-3 space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
                    Contact Name
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-3" />
                    <input
                      type="text"
                      required
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="e.g. Ramesh Kumar"
                      className="w-full pl-9 pr-3 py-2 rounded-xl text-xs border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
                    Phone Number
                  </label>
                  <div className="flex rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] overflow-hidden focus-within:border-[#B7F34A]">
                    <select
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="px-2 py-2 text-xs bg-[#EEF2EA] dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2] border-r border-[#DCE4D5] dark:border-[#262C26] outline-none font-semibold"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.label} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="98765 43210"
                      className="flex-1 px-3 py-2 text-xs bg-transparent text-[#172017] dark:text-[#F5F7F2] outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] hover:bg-[#A6E538] text-[#090B0A] transition-colors disabled:opacity-60"
                >
                  {isSubmitting ? "Saving Contact..." : "Save Contact"}
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#DCE4D5] dark:border-[#262C26] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-[#566156] dark:text-[#A0A69D] hover:bg-[#F6F8F4] dark:hover:bg-[#111411]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
