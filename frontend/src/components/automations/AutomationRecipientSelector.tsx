"use client";

import React, { useMemo, useState } from "react";
import { User, Search, Plus, ShieldCheck, Phone } from "lucide-react";

export interface RecipientContact {
  id: number;
  name: string;
  phone: string;
  email?: string | null;
  preferred_language?: string;
  relationship_type?: string;
}

interface AutomationRecipientSelectorProps {
  contacts: RecipientContact[];
  selectedContactId: number | "";
  onSelectContact: (contactId: number) => void;
  consentStatus: "GRANTED" | "REVOKED";
  isUpdatingConsent: boolean;
  onToggleConsent: () => void;
  onOpenAddContact: () => void;
}

export default function AutomationRecipientSelector({
  contacts,
  selectedContactId,
  onSelectContact,
  consentStatus,
  isUpdatingConsent,
  onToggleConsent,
  onOpenAddContact,
}: AutomationRecipientSelectorProps) {
  const [searchQuery, setSearchQuery] = useState("");

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.email && c.email.toLowerCase().includes(q))
    );
  }, [contacts, searchQuery]);

  const selectedContact = useMemo(
    () => contacts.find((c) => c.id === Number(selectedContactId)),
    [contacts, selectedContactId]
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-brand-500" />
          <span>Recipient Contact *</span>
        </label>
        <button
          type="button"
          onClick={onOpenAddContact}
          className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1"
        >
          <Plus className="w-3 h-3" />
          <span>Add New Contact</span>
        </button>
      </div>

      {contacts.length === 0 ? (
        <div className="p-4 rounded-2xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span>No saved contacts available. Add a contact to target this automation.</span>
          <button
            type="button"
            onClick={onOpenAddContact}
            className="px-3.5 py-1.5 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-500 transition-colors self-start sm:self-auto"
          >
            Create Contact
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="Search saved contacts by name or phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <select
            aria-label="Select recipient contact"
            required
            value={selectedContactId}
            onChange={(e) => onSelectContact(Number(e.target.value))}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
          >
            <option value="">Choose a contact...</option>
            {filteredContacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} • {c.phone} {c.relationship_type ? `(${c.relationship_type})` : ""}
              </option>
            ))}
          </select>

          {selectedContact && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px]">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-semibold">
                  <Phone className="w-3 h-3 text-slate-400" />
                  <span className="font-mono">{selectedContact.phone}</span>
                  <span className="text-slate-400">•</span>
                  <span className="uppercase text-brand-600 dark:text-brand-400 font-bold">
                    {selectedContact.preferred_language || "en"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ShieldCheck
                    className={`w-3.5 h-3.5 ${
                      consentStatus === "REVOKED" ? "text-rose-500" : "text-emerald-500"
                    }`}
                  />
                  <span className="text-slate-600 dark:text-slate-300 font-medium">
                    Outbound AI Call Consent:{" "}
                    <strong
                      className={
                        consentStatus === "REVOKED"
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }
                    >
                      {consentStatus}
                    </strong>
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={isUpdatingConsent}
                onClick={onToggleConsent}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors self-start sm:self-center ${
                  consentStatus === "REVOKED"
                    ? "bg-emerald-600 text-white hover:bg-emerald-500"
                    : "bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-rose-100 hover:text-rose-700"
                }`}
              >
                {isUpdatingConsent
                  ? "Updating..."
                  : consentStatus === "REVOKED"
                  ? "Grant Consent"
                  : "Revoke Consent"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
