"use client";

import React, { useEffect, useState } from "react";
import { X, Phone, Mail, User, Plus, Trash2, AlertCircle } from "lucide-react";
import { api } from "@/lib/api";
import type { ContactFormData } from "./ContactFormModal";

interface QuickAddContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  onContactAdded: () => void;
  initialData?: ContactFormData | null;
}

const COUNTRY_CODES = [
  { label: "+91 (IN)", value: "+91" },
  { label: "+1 (US/CA)", value: "+1" },
  { label: "+44 (UK)", value: "+44" },
  { label: "+971 (UAE)", value: "+971" },
  { label: "+65 (SG)", value: "+65" },
  { label: "+61 (AU)", value: "+61" },
];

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

/**
 * Simple phone-style Add Contact dialog used on the Dashboard.
 * Saves a person's name, phone number(s), and optional email without extra clutter or share-contact prompts.
 */
export default function QuickAddContactModal({
  isOpen,
  onClose,
  onContactAdded,
  initialData,
}: QuickAddContactModalProps) {
  const [contactName, setContactName] = useState("");
  const [countryCode, setCountryCode] = useState("+91");
  const [phone, setPhone] = useState("");
  const [extraPhones, setExtraPhones] = useState<Array<{ id: string; countryCode: string; phone: string }>>([]);
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    const full =
      initialData?.name ||
      [initialData?.first_name, initialData?.last_name].filter(Boolean).join(" ") ||
      "";
    setContactName(full);
    setPhone(initialData?.phone || "");
    setCountryCode(initialData?.country_calling_code || "+91");
    setExtraPhones([]);
    setEmail(initialData?.email || "");
  }, [isOpen, initialData]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedName = contactName.trim();
    if (!trimmedName) {
      setErrorMsg("Please enter a contact name.");
      return;
    }

    const primaryCheck = normalizePhone(phone, countryCode);
    if (!primaryCheck.valid) {
      setErrorMsg(primaryCheck.error || "Please enter a valid phone number.");
      return;
    }

    const allNumbers: Array<{ formatted: string; cc: string }> = [
      { formatted: primaryCheck.formatted, cc: countryCode },
    ];
    for (const item of extraPhones) {
      if (!item.phone.trim()) continue;
      const check = normalizePhone(item.phone, item.countryCode);
      if (!check.valid) {
        setErrorMsg(check.error || "Please enter valid phone numbers.");
        return;
      }
      if (!allNumbers.some((n) => n.formatted === check.formatted)) {
        allNumbers.push({ formatted: check.formatted, cc: item.countryCode });
      }
    }

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail) {
      const emailRegex = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;
      if (!emailRegex.test(cleanEmail)) {
        setErrorMsg("Please enter a valid email address.");
        return;
      }
    }

    const parts = trimmedName.split(/\s+/);
    const firstName = parts[0] || trimmedName;
    const lastName = parts.slice(1).join(" ") || "";

    const buildPayload = (formattedPhone: string, cc: string) => ({
      first_name: firstName,
      last_name: lastName || undefined,
      name: trimmedName,
      phone: formattedPhone,
      country_calling_code: cc,
      email: cleanEmail || null,
    });

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      if (allNumbers.length === 1) {
        await api.createContact(buildPayload(allNumbers[0].formatted, allNumbers[0].cc));
      } else {
        const res = await api.bulkImportContacts(allNumbers.map((n) => buildPayload(n.formatted, n.cc)));
        if ((res?.imported_count || 0) === 0 && (res?.skipped_duplicates_count || 0) > 0) {
          setErrorMsg("All entered phone numbers are already saved in your contacts.");
          setIsSubmitting(false);
          return;
        }
      }
      onContactAdded();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not save contact.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs">
      <div className="max-w-md w-full rounded-3xl border border-[#DCE4D5] dark:border-[#262C26] bg-white dark:bg-[#191D19] shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/25 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center">
              <User className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                Save Contact
              </h2>
              <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                Save contact name and phone number
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save contact modal"
            className="p-2 rounded-xl text-[#566156] hover:bg-[#F6F8F4] dark:text-[#A0A69D] dark:hover:bg-[#111411]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
              Name <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <User className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-3" />
              <input
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="e.g. Ramesh Kumar"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-xs border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
              Phone Number <span className="text-rose-500">*</span>
            </label>
            <div className="flex rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] overflow-hidden focus-within:border-[#B7F34A]">
              <select
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="px-2.5 py-2.5 text-xs bg-[#EEF2EA] dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2] border-r border-[#DCE4D5] dark:border-[#262C26] outline-none font-semibold"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.label} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <div className="relative flex-1">
                <Phone className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-3" />
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98765 43210"
                  className="w-full pl-8 pr-3 py-2.5 text-xs bg-transparent text-[#172017] dark:text-[#F5F7F2] outline-none"
                />
              </div>
            </div>

            {extraPhones.map((extra, idx) => (
              <div key={extra.id} className="flex items-center gap-2">
                <div className="flex-1 flex rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] overflow-hidden">
                  <select
                    value={extra.countryCode}
                    onChange={(e) =>
                      setExtraPhones((prev) =>
                        prev.map((p) => (p.id === extra.id ? { ...p, countryCode: e.target.value } : p))
                      )
                    }
                    className="px-2.5 py-2 text-xs bg-[#EEF2EA] dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2] border-r border-[#DCE4D5] dark:border-[#262C26] outline-none font-semibold"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={`${c.label}-${idx}`} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    value={extra.phone}
                    onChange={(e) =>
                      setExtraPhones((prev) =>
                        prev.map((p) => (p.id === extra.id ? { ...p, phone: e.target.value } : p))
                      )
                    }
                    placeholder={`Phone #${idx + 2}`}
                    className="flex-1 px-3 py-2 text-xs bg-transparent text-[#172017] dark:text-[#F5F7F2] outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setExtraPhones((prev) => prev.filter((p) => p.id !== extra.id))}
                  className="p-2 rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}

            <button
              type="button"
              onClick={() =>
                setExtraPhones((prev) => [
                  ...prev,
                  { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, countryCode, phone: "" },
                ])
              }
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
            >
              <Plus className="w-3 h-3" />
              <span>Add another phone number</span>
            </button>
          </div>

          <div>
            <label className="block text-xs font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
              Email (Optional)
            </label>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-3" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-xl text-xs border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-[#566156] dark:text-[#A0A69D] hover:bg-[#F6F8F4] dark:hover:bg-[#111411]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] hover:bg-[#A6E538] text-[#090B0A] transition-colors disabled:opacity-60"
            >
              {isSubmitting ? "Saving..." : "Save Contact"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
