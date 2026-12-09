"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  User,
  Phone,
  Mail,
  Building,
  Globe,
  MapPin,
  Lock,
  Unlock,
  AlertCircle,
  CheckCircle2,
  FileText,
  Plus,
  Trash2,
  Loader2,
  Sparkles,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

export interface ContactFormData {
  id?: number;
  first_name?: string;
  last_name?: string;
  name?: string;
  phone: string;
  country_calling_code?: string;
  email?: string;
  company?: string;
  country?: string;
  street_address?: string;
  city?: string;
  zip_code?: string;
  notes?: string;
  private_contact?: boolean;
  preferred_language?: string;
  inbound_handling?: "default" | "ai_speak" | "forward_owner" | "voicemail";
  relationship_type?: string;
  relationship?: string;
  organization?: string;
}

interface ContactFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveSuccess: (savedContact: any) => void;
  initialData?: ContactFormData | null;
  onOpenShareList?: () => void;
}

const COUNTRY_OPTIONS = [
  { name: "India", code: "+91" },
  { name: "United States", code: "+1" },
  { name: "United Kingdom", code: "+44" },
  { name: "Canada", code: "+1" },
  { name: "Australia", code: "+61" },
  { name: "United Arab Emirates", code: "+971" },
  { name: "Singapore", code: "+65" },
  { name: "Germany", code: "+49" },
  { name: "Saudi Arabia", code: "+966" },
  { name: "Qatar", code: "+974" },
  { name: "France", code: "+33" },
  { name: "Japan", code: "+81" },
  { name: "Malaysia", code: "+60" },
  { name: "New Zealand", code: "+64" },
  { name: "South Africa", code: "+27" },
];

function normalizeClientPhone(
  rawPhone: string,
  countryCode: string
): { valid: boolean; formatted: string; error?: string } {
  const cleanedDigits = rawPhone.trim().replace(/[\s\-\(\)]/g, "");
  if (!cleanedDigits) {
    return { valid: false, formatted: "", error: "Please enter a phone number." };
  }
  if (cleanedDigits.startsWith("+")) {
    const pureDigits = cleanedDigits.slice(1);
    if (pureDigits.length < 7 || pureDigits.length > 15 || !/^\d+$/.test(pureDigits)) {
      return {
        valid: false,
        formatted: "",
        error: "Please enter a valid international phone number (7 to 15 digits).",
      };
    }
    return { valid: true, formatted: cleanedDigits };
  }
  const withoutLeadingZero = cleanedDigits.replace(/^0+/, "");
  if (withoutLeadingZero.length < 7 || withoutLeadingZero.length > 15 || !/^\d+$/.test(withoutLeadingZero)) {
    return {
      valid: false,
      formatted: "",
      error: "Please enter a valid mobile number (7 to 15 digits).",
    };
  }
  return { valid: true, formatted: `${countryCode}${withoutLeadingZero}` };
}

export default function ContactFormModal({
  isOpen,
  onClose,
  onSaveSuccess,
  initialData,
  onOpenShareList,
}: ContactFormModalProps) {
  const { user } = useAuth();
  const isEditMode = Boolean(initialData && initialData.id);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [countryCode, setCountryCode] = useState("+91");
  const [additionalPhones, setAdditionalPhones] = useState<
    Array<{ id: string; countryCode: string; phone: string }>
  >([]);
  const [email, setEmail] = useState("");
  const [emailLookup, setEmailLookup] = useState<{
    loading: boolean;
    contacts: any[];
    sharedUser: any | null;
  }>({ loading: false, contacts: [], sharedUser: null });
  const [company, setCompany] = useState("");
  const [country, setCountry] = useState("India");
  const [streetAddress, setStreetAddress] = useState("");
  const [city, setCity] = useState("");
  const [zipCode, setZipCode] = useState("");
  const [notes, setNotes] = useState("");
  const [relationship, setRelationship] = useState("personal");
  const [privateContact, setPrivateContact] = useState(false);
  const [preferredLanguage, setPreferredLanguage] = useState("en");
  const [inboundHandling, setInboundHandling] = useState<"default" | "ai_speak" | "forward_owner" | "voicemail">("default");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Sync initialData when opening in edit mode or resetting for add mode
  useEffect(() => {
    if (isOpen) {
      setErrorMessage(null);
      if (initialData) {
        // Extract first and last name if available or split from name
        let fName = initialData.first_name || "";
        let lName = initialData.last_name || "";
        if (!fName && !lName && initialData.name) {
          const parts = initialData.name.trim().split(" ");
          fName = parts[0] || "";
          lName = parts.slice(1).join(" ") || "";
        }
        setFirstName(fName);
        setLastName(lName);

        // Parse phone and country code
        let rawPhone = initialData.phone || "";
        let cCode = initialData.country_calling_code || "+91";
        if (rawPhone.startsWith("+91")) {
          cCode = "+91";
          rawPhone = rawPhone.slice(3);
        } else if (rawPhone.startsWith("+")) {
          const matched = COUNTRY_OPTIONS.find((c) => rawPhone.startsWith(c.code));
          if (matched) {
            cCode = matched.code;
            rawPhone = rawPhone.slice(matched.code.length);
          }
        }
        setPhone(rawPhone);
        setCountryCode(cCode);
        setAdditionalPhones([]);

        setEmail(initialData.email || "");
        setCompany(initialData.company || "");
        setCountry(initialData.country || "India");
        setStreetAddress(initialData.street_address || "");
        setCity(initialData.city || "");
        setZipCode(initialData.zip_code || "");
        setNotes(initialData.notes || "");
        setRelationship(initialData.relationship_type || initialData.relationship || "personal");
        setPrivateContact(Boolean(initialData.private_contact));
        setPreferredLanguage(initialData.preferred_language || "en");
        setInboundHandling(initialData.inbound_handling || "default");
      } else {
        // Reset fields and pre-fill logged-in user's real email so all single-email contacts link & display automatically
        setFirstName("");
        setLastName("");
        setPhone("");
        setCountryCode("+91");
        setAdditionalPhones([]);
        setEmail(user?.email || "");
        setEmailLookup({ loading: false, contacts: [], sharedUser: null });
        setCompany("");
        setCountry("India");
        setStreetAddress("");
        setCity("");
        setZipCode("");
        setNotes("");
        setRelationship("personal");
        setPrivateContact(false);
        setPreferredLanguage(user?.preferred_language || "en");
        setInboundHandling("default");
      }
    }
  }, [isOpen, initialData, user?.email, user?.preferred_language]);

  // Live auto-lookup: whenever an email is entered, automatically display all linked phone numbers/contacts
  useEffect(() => {
    if (!isOpen) return;
    const clean = email.trim().toLowerCase();
    const emailRegex = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;
    if (!clean || !emailRegex.test(clean)) {
      setEmailLookup({ loading: false, contacts: [], sharedUser: null });
      return;
    }

    let cancelled = false;
    setEmailLookup((prev) => ({ ...prev, loading: true }));
    const timer = setTimeout(async () => {
      try {
        const res = await api.findContactsByEmail(clean);
        if (cancelled) return;
        const foundContacts = Array.isArray(res?.contacts) ? res.contacts : [];
        const sharedUser = res?.shared_user || null;
        setEmailLookup({
          loading: false,
          contacts: foundContacts,
          sharedUser,
        });
        // Auto-fill name/language for convenience when starting fresh
        if (!isEditMode) {
          const suggestedName =
            foundContacts[0]?.name || sharedUser?.full_name || "";
          if (suggestedName) {
            const parts = suggestedName.trim().split(/\s+/);
            setFirstName((prev) => (prev.trim() ? prev : parts[0] || ""));
            setLastName((prev) => (prev.trim() ? prev : parts.slice(1).join(" ") || ""));
          }
          const suggestedLang =
            foundContacts[0]?.preferred_language || sharedUser?.preferred_language;
          if (suggestedLang) {
            setPreferredLanguage(suggestedLang);
          }
        }
      } catch {
        if (!cancelled) {
          setEmailLookup({ loading: false, contacts: [], sharedUser: null });
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, email, isEditMode]);

  if (!isOpen) return null;

  const handleCountryChange = (selectedCountryName: string) => {
    setCountry(selectedCountryName);
    const matched = COUNTRY_OPTIONS.find((c) => c.name === selectedCountryName);
    if (matched) {
      setCountryCode(matched.code);
    }
  };

  const handleAddAdditionalNumber = () => {
    setAdditionalPhones((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, countryCode, phone: "" },
    ]);
  };

  const handleRemoveAdditionalNumber = (id: string) => {
    setAdditionalPhones((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!firstName.trim()) {
      setErrorMessage("Please enter a first name.");
      return;
    }
    if (!lastName.trim()) {
      setErrorMessage("Please enter a last name.");
      return;
    }

    const primaryCheck = normalizeClientPhone(phone, countryCode);
    if (!primaryCheck.valid) {
      setErrorMessage(primaryCheck.error || "Please enter a valid phone number.");
      return;
    }

    const extraEntries: Array<{ formatted: string; countryCode: string }> = [];
    for (const extra of additionalPhones) {
      if (!extra.phone.trim()) continue;
      const check = normalizeClientPhone(extra.phone, extra.countryCode);
      if (!check.valid) {
        setErrorMessage(check.error || "Please enter valid phone numbers for all entries.");
        return;
      }
      extraEntries.push({ formatted: check.formatted, countryCode: extra.countryCode });
    }

    // Email validation
    if (email.trim()) {
      const emailRegex = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;
      if (!emailRegex.test(email.trim().toLowerCase())) {
        setErrorMessage("Please enter a valid email address (e.g. name@example.com).");
        return;
      }
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    const buildPayload = (formattedPhone: string, cc: string) => ({
      first_name: firstName.trim(),
      last_name: lastName.trim(),
      name: `${firstName.trim()} ${lastName.trim()}`,
      phone: formattedPhone,
      country_calling_code: cc,
      email: email.trim() ? email.trim().toLowerCase() : null,
      company: company.trim() ? company.trim() : null,
      organization: company.trim() ? company.trim() : null,
      relationship: relationship,
      relationship_type: relationship,
      country: country.trim() ? country.trim() : "India",
      street_address: streetAddress.trim() ? streetAddress.trim() : null,
      city: city.trim() ? city.trim() : null,
      zip_code: zipCode.trim() ? zipCode.trim() : null,
      notes: notes.trim() ? notes.trim() : null,
      private_contact: privateContact,
      preferred_language: preferredLanguage,
      inbound_handling: inboundHandling,
    });

    try {
      let savedResult;
      if (isEditMode && initialData?.id) {
        savedResult = await api.updateContact(
          initialData.id,
          buildPayload(primaryCheck.formatted, countryCode)
        );
      } else {
        const seen = new Set<string>([primaryCheck.formatted]);
        const allNumbers: Array<{ formatted: string; countryCode: string }> = [
          { formatted: primaryCheck.formatted, countryCode },
        ];
        for (const item of extraEntries) {
          if (!seen.has(item.formatted)) {
            seen.add(item.formatted);
            allNumbers.push(item);
          }
        }

        if (allNumbers.length === 1) {
          savedResult = await api.createContact(
            buildPayload(allNumbers[0].formatted, allNumbers[0].countryCode)
          );
        } else {
          const batchRes = await api.bulkImportContacts(
            allNumbers.map((n) => buildPayload(n.formatted, n.countryCode))
          );
          if ((batchRes?.imported_count || 0) === 0 && (batchRes?.skipped_duplicates_count || 0) > 0) {
            setErrorMessage("All entered phone numbers are already saved in your contacts list.");
            setIsSubmitting(false);
            return;
          }
          savedResult = batchRes?.contacts?.[0] || batchRes;
        }
      }
      onSaveSuccess(savedResult);
      onClose();
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to save contact. Please check your connection and inputs.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="glass-card max-w-xl w-full max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 dark:border-slate-800 shadow-glow relative overflow-hidden bg-white dark:bg-slate-900">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 flex items-center justify-center shadow-xs">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white leading-tight">
                {isEditMode ? "Edit Contact" : "Add New Contact"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isEditMode
                  ? "Update verified details for this contact."
                  : "Save a new contact to your personal CallMate AI directory."}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body - Scrollable */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
          {!isEditMode && onOpenShareList && (
            <div className="p-3 rounded-2xl border border-brand-200 dark:border-brand-800/70 bg-brand-50/60 dark:bg-brand-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <p className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>Want to add your entire phone or Google contact list?</span>
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Share all contacts at once via Device Contact Picker, .vcf/.csv upload, or bulk list paste.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenShareList();
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-xs shrink-0 transition-all"
              >
                Share All Contact List
              </button>
            </div>
          )}

          {errorMessage && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Row 1: First Name & Last Name (Two Columns) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                First Name <span className="text-rose-500 font-bold">*</span>
              </label>
              <input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="e.g. Ramesh"
                required
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Last Name <span className="text-rose-500 font-bold">*</span>
              </label>
              <input
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="e.g. Kumar"
                required
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
              />
            </div>
          </div>

          {/* Row 2: Phone & Email (Two Columns) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Phone <span className="text-rose-500 font-bold">*</span>
              </label>
              <div className="flex rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 overflow-hidden focus-within:ring-2 focus-within:ring-brand-500 transition-all">
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="px-2.5 py-2.5 text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-r border-slate-300 dark:border-slate-700 outline-none cursor-pointer font-medium"
                >
                  {COUNTRY_OPTIONS.map((c) => (
                    <option key={c.name} value={c.code}>
                      {c.code} ({c.name})
                    </option>
                  ))}
                </select>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98765 43210"
                  required
                  className="flex-1 px-3 py-2.5 text-xs bg-transparent text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Email (Link Multiple Numbers)
                </label>
                {user?.email && !isEditMode && email.trim().toLowerCase() !== user.email.toLowerCase() && (
                  <button
                    type="button"
                    onClick={() => setEmail(user.email || "")}
                    className="text-[10px] font-bold text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    Use My Email
                  </button>
                )}
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ramesh@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
              />
            </div>
          </div>

          {/* Multi-Number Storage under Single Email */}
          {!isEditMode && (
            <div className="space-y-2.5">
              {additionalPhones.map((extra, idx) => (
                <div key={extra.id} className="flex items-center gap-2">
                  <div className="flex-1 flex rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 overflow-hidden focus-within:ring-2 focus-within:ring-brand-500">
                    <select
                      value={extra.countryCode}
                      onChange={(e) =>
                        setAdditionalPhones((prev) =>
                          prev.map((item) =>
                            item.id === extra.id ? { ...item, countryCode: e.target.value } : item
                          )
                        )
                      }
                      className="px-2.5 py-2 text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-r border-slate-300 dark:border-slate-700 outline-none font-medium"
                    >
                      {COUNTRY_OPTIONS.map((c) => (
                        <option key={`${c.name}-${idx}`} value={c.code}>
                          {c.code} ({c.name})
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={extra.phone}
                      onChange={(e) =>
                        setAdditionalPhones((prev) =>
                          prev.map((item) =>
                            item.id === extra.id ? { ...item, phone: e.target.value } : item
                          )
                        )
                      }
                      placeholder={`Additional Phone #${idx + 2}`}
                      className="flex-1 px-3 py-2 text-xs bg-transparent text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveAdditionalNumber(extra.id)}
                    className="p-2 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    title="Remove number"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <button
                type="button"
                onClick={handleAddAdditionalNumber}
                className="inline-flex items-center gap-1.5 text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:text-brand-700 px-2.5 py-1.5 rounded-lg bg-brand-50/80 dark:bg-brand-950/40 border border-brand-200/70 dark:border-brand-800/50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Another Phone Number Under This Email</span>
              </button>
            </div>
          )}

          {/* Auto-Display Linked Contacts & Phone Numbers for Typed Email */}
          {(emailLookup.loading ||
            emailLookup.contacts.length > 0 ||
            emailLookup.sharedUser) && (
            <div className="p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300">
                  {emailLookup.loading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {emailLookup.loading
                      ? "Checking contacts linked to this email..."
                      : `Auto-Detected ${emailLookup.contacts.length} Linked Phone${
                          emailLookup.contacts.length === 1 ? "" : "s"
                        } for ${email.trim().toLowerCase()}`}
                  </span>
                </span>
              </div>

              {emailLookup.contacts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {emailLookup.contacts.map((c: any) => (
                    <span
                      key={c.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-slate-800 dark:text-slate-100"
                    >
                      <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      <span>{c.name}:</span>
                      <span className="font-mono font-bold">{c.phone}</span>
                    </span>
                  ))}
                </div>
              )}

              {emailLookup.sharedUser && emailLookup.contacts.length === 0 && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  Matched CallMate Profile:{" "}
                  <span className="font-bold">{emailLookup.sharedUser.full_name}</span>
                  {emailLookup.sharedUser.phone ? ` (${emailLookup.sharedUser.phone})` : ""}
                </p>
              )}
            </div>
          )}

          {/* Row 3: Company (Full Width) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Company
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="e.g. Infosys, Apollo Clinic, Freelance"
              className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
            />
          </div>

          {/* Row 4: Country Dropdown (Full Width) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Country
            </label>
            <select
              value={country}
              onChange={(e) => handleCountryChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all font-medium"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Row 5: Street Address (Full Width) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Street Address
            </label>
            <input
              type="text"
              value={streetAddress}
              onChange={(e) => setStreetAddress(e.target.value)}
              placeholder="e.g. #42, 5th Cross, Indiranagar"
              className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
            />
          </div>

          {/* Row 6: City & ZIP Code (Two Columns) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                City
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Bengaluru"
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                ZIP Code
              </label>
              <input
                type="text"
                value={zipCode}
                onChange={(e) => setZipCode(e.target.value)}
                placeholder="e.g. 560038"
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all"
              />
            </div>
          </div>

          {/* Row 7: Preferred Language & Relationship (Two Columns) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Preferred Language
              </label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all font-medium"
              >
                <option value="en">English (India)</option>
                <option value="hi">हिंदी (Hindi)</option>
                <option value="kn">ಕನ್ನಡ (Kannada)</option>
                <option value="ta">தமிழ் (Tamil)</option>
                <option value="te">తెలుగు (Telugu)</option>
                <option value="ml">മലയാളം (Malayalam)</option>
                <option value="mr">मराठी (Marathi)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Relationship
              </label>
              <select
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all font-medium capitalize"
              >
                <option value="personal">Personal</option>
                <option value="business">Business</option>
                <option value="family">Family</option>
                <option value="vendor">Vendor</option>
                <option value="client">Client</option>
                <option value="colleague">Colleague</option>
              </select>
            </div>
          </div>

          {/* Row 8: Inbound Call Handling (Receive & AI Speak) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              When They Call Me (Inbound AI Mode)
            </label>
            <select
              value={inboundHandling}
              onChange={(e) => setInboundHandling(e.target.value as "default" | "ai_speak" | "forward_owner" | "voicemail")}
              className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all font-medium"
            >
              <option value="default">Follow My Line Default</option>
              <option value="ai_speak">Receive &amp; AI Assistant Speaks With Them</option>
              <option value="forward_owner">Ring Me First → AI Pickup If Unanswered</option>
              <option value="voicemail">Direct Voicemail Only</option>
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Choose &ldquo;Receive &amp; AI Assistant Speaks With Them&rdquo; so your AI answers and interacts personally whenever this contact calls.
            </p>
          </div>

          {/* Row 9: Private Notes Textarea (Full Width) */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Private Notes
              </label>
              <span className="text-[10px] text-slate-400">
                Private to your account only
              </span>
            </div>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Preferred call timings, relationship details, or special instructions..."
              className="w-full px-3.5 py-2.5 rounded-xl text-xs border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-all resize-none"
            />
          </div>

          {/* Row 8: Private Contact Toggle */}
          <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                privateContact
                  ? "bg-purple-100 dark:bg-purple-950 text-purple-600 dark:text-purple-300"
                  : "bg-slate-200 dark:bg-slate-700 text-slate-500"
              }`}>
                {privateContact ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
              </div>
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Private Contact
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Keep this contact strictly private to your account only and exclude from opt-in sharing.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={privateContact}
              onClick={() => setPrivateContact(!privateContact)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                privateContact ? "bg-brand-600" : "bg-slate-300 dark:bg-slate-700"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  privateContact ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </form>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/60 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-50 transition-all flex items-center gap-2"
          >
            {isSubmitting ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Saving...</span>
              </>
            ) : (
              <span>Save Contact</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

