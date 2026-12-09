"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Smartphone,
  Upload,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  CheckSquare,
  Square,
  Download,
  ClipboardPaste
} from "lucide-react";
import { api } from "@/lib/api";

interface DeviceContactImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (importedCount: number, skippedCount: number) => void;
}

interface ParsedContact {
  id: string;
  first_name: string;
  last_name: string;
  name: string;
  phone: string;
  email?: string;
  company?: string;
  selected: boolean;
  isValidPhone: boolean;
}

function splitName(fullName: string): { first: string; last: string; full: string } {
  const cleaned = fullName.trim().replace(/\s+/g, " ");
  if (!cleaned) return { first: "", last: "", full: "" };
  const parts = cleaned.split(" ");
  return {
    first: parts[0] || "",
    last: parts.slice(1).join(" ") || "",
    full: cleaned,
  };
}

function isPhoneValid(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

const VALID_EMAIL_REGEX = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;

function sanitizeOptionalEmail(raw?: string | null): string | undefined {
  const cleaned = (raw || "").trim().toLowerCase();
  return cleaned && VALID_EMAIL_REGEX.test(cleaned) ? cleaned : undefined;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseVCard(text: string): ParsedContact[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const parsed: ParsedContact[] = [];

  cards.forEach((card, index) => {
    const lines = card.split(/\r?\n/);
    let fullName = "";
    let firstName = "";
    let lastName = "";
    let phone = "";
    let email = "";
    let company = "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || /^END:VCARD/i.test(line)) continue;
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;

      const keyPart = line.slice(0, colonIdx).toUpperCase();
      const valPart = line.slice(colonIdx + 1).trim();
      const prop = keyPart.split(";")[0];

      if (prop === "FN" && valPart) {
        fullName = valPart;
      } else if (prop === "N" && valPart) {
        const parts = valPart.split(";");
        lastName = (parts[0] || "").trim();
        firstName = (parts[1] || "").trim();
      } else if (prop === "TEL" && valPart && !phone) {
        phone = valPart.replace(/^tel:/i, "").trim();
      } else if (prop === "EMAIL" && valPart && !email) {
        email = valPart;
      } else if (prop === "ORG" && valPart && !company) {
        company = valPart.split(";")[0].trim();
      }
    }

    if (!phone) return;

    if (!fullName) {
      fullName = `${firstName} ${lastName}`.trim() || `Contact ${index + 1}`;
    }
    if (!firstName && !lastName) {
      const split = splitName(fullName);
      firstName = split.first;
      lastName = split.last;
    }

    const valid = isPhoneValid(phone);
    parsed.push({
      id: `vcf-${index}-${Date.now()}`,
      first_name: firstName,
      last_name: lastName,
      name: fullName,
      phone,
      email: sanitizeOptionalEmail(email),
      company: company || undefined,
      selected: valid,
      isValidPhone: valid,
    });
  });

  return parsed;
}

export default function DeviceContactImportModal({
  isOpen,
  onClose,
  onImportComplete,
}: DeviceContactImportModalProps) {
  const [isSupported, setIsSupported] = useState(false);
  const [activeMode, setActiveMode] = useState<"file" | "paste">("file");
  const [pasteText, setPasteText] = useState("");
  const [selectedContacts, setSelectedContacts] = useState<ParsedContact[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const supported = "contacts" in navigator && "ContactsManager" in window;
      setIsSupported(supported);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setSelectedContacts([]);
      setPasteText("");
      setStatusMessage(null);
      setIsImporting(false);
      setActiveMode("file");
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // Trigger Native Web Contact Picker API (supported mobile browsers)
  const handleSelectFromDevice = async () => {
    setStatusMessage(null);
    try {
      const props = ["name", "tel", "email"];
      const opts = { multiple: true };
      const contacts = await (navigator as any).contacts.select(props, opts);

      if (!contacts || contacts.length === 0) {
        setStatusMessage({ type: "info", text: "No contacts were selected from your device." });
        return;
      }

      const parsed: ParsedContact[] = contacts
        .map((c: any, index: number) => {
          const rawName = Array.isArray(c.name) ? c.name[0] : (c.name || "Contact");
          const split = splitName(String(rawName));
          const rawPhone = String(Array.isArray(c.tel) ? c.tel[0] : (c.tel || "")).trim();
          const rawEmail = String(Array.isArray(c.email) ? c.email[0] : (c.email || "")).trim();
          const valid = isPhoneValid(rawPhone);

          return {
            id: `device-${index}-${Date.now()}`,
            first_name: split.first || "Contact",
            last_name: split.last,
            name: split.full || "Contact",
            phone: rawPhone,
            email: sanitizeOptionalEmail(rawEmail),
            selected: valid,
            isValidPhone: valid,
          };
        })
        .filter((c: ParsedContact) => c.phone.length > 0);

      if (parsed.length === 0) {
        setStatusMessage({ type: "error", text: "Selected device contacts did not contain phone numbers." });
        return;
      }

      setSelectedContacts(parsed);
      setStatusMessage({
        type: "info",
        text: `Loaded ${parsed.length} contact${parsed.length === 1 ? "" : "s"} from your device. Review and confirm below.`
      });
    } catch (err: any) {
      if (err.name !== "AbortError") {
        setStatusMessage({
          type: "error",
          text: err.message || "Failed to access device contacts. Please ensure permission was granted."
        });
      }
    }
  };

  // Download sample CSV template
  const handleDownloadTemplate = () => {
    const sample = "First Name,Last Name,Phone,Email,Company\nAnanya,Sharma,+919876543210,ananya@example.com,CallMate\nRavi,Kumar,+919876500111,ravi@example.com,\n";
    const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "callmate-contacts-template.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // CSV or vCard File Import (Works on all Desktop & Mobile browsers)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setStatusMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    const fileName = file.name.toLowerCase();
    const reader = new FileReader();

    reader.onload = (event) => {
      try {
        const rawText = String(event.target?.result || "").replace(/^\uFEFF/, "");

        if (fileName.endsWith(".vcf") || /BEGIN:VCARD/i.test(rawText)) {
          const parsedVcf = parseVCard(rawText);
          if (parsedVcf.length === 0) {
            setStatusMessage({ type: "error", text: "No valid contacts with phone numbers found in the vCard file." });
            return;
          }
          setSelectedContacts(parsedVcf);
          setStatusMessage({
            type: "info",
            text: `Loaded ${parsedVcf.length} contact${parsedVcf.length === 1 ? "" : "s"} from vCard. Review and confirm below.`
          });
          return;
        }

        const lines = rawText.split(/\r?\n/).filter((line) => line.trim().length > 0);
        if (lines.length < 2) {
          setStatusMessage({ type: "error", text: "CSV file is empty or missing contact rows below the header." });
          return;
        }

        const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
        const fNameIdx = headers.findIndex((h) => h.includes("first") || h === "fname");
        const lNameIdx = headers.findIndex((h) => h.includes("last") || h === "lname");
        const nameIdx = headers.findIndex((h) => h.includes("name") && !h.includes("first") && !h.includes("last"));
        const phoneIdx = headers.findIndex((h) => h.includes("phone") || h.includes("mobile") || h.includes("tel"));
        const emailIdx = headers.findIndex((h) => h.includes("email") || h.includes("mail"));
        const compIdx = headers.findIndex((h) => h.includes("company") || h.includes("org"));

        if (phoneIdx === -1) {
          setStatusMessage({ type: "error", text: "CSV must include a 'Phone' or 'Mobile' column header." });
          return;
        }

        const parsed: ParsedContact[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = parseCsvLine(lines[i]);
          const phoneVal = (cols[phoneIdx] || "").trim();
          if (!phoneVal) continue;

          let fName = fNameIdx !== -1 ? (cols[fNameIdx] || "").trim() : "";
          let lName = lNameIdx !== -1 ? (cols[lNameIdx] || "").trim() : "";
          let fullName = nameIdx !== -1 ? (cols[nameIdx] || "").trim() : "";

          if (!fName && !lName && fullName) {
            const parts = splitName(fullName);
            fName = parts.first;
            lName = parts.last;
          } else if (!fullName) {
            fullName = `${fName} ${lName}`.trim();
          }

          if (!fName && !fullName) {
            fName = `Contact ${i}`;
            fullName = fName;
          }

          const valid = isPhoneValid(phoneVal);
          parsed.push({
            id: `csv-${i}-${Date.now()}`,
            first_name: fName,
            last_name: lName,
            name: fullName,
            phone: phoneVal,
            email: emailIdx !== -1 && cols[emailIdx] ? sanitizeOptionalEmail(cols[emailIdx]) : undefined,
            company: compIdx !== -1 && cols[compIdx] ? cols[compIdx].trim() : undefined,
            selected: valid,
            isValidPhone: valid,
          });
        }

        if (parsed.length === 0) {
          setStatusMessage({ type: "error", text: "No valid contacts found in the uploaded file." });
          return;
        }

        setSelectedContacts(parsed);
        setStatusMessage({
          type: "info",
          text: `Loaded ${parsed.length} contact${parsed.length === 1 ? "" : "s"}. Review and confirm import below.`
        });
      } catch {
        setStatusMessage({ type: "error", text: "Failed to parse the file. Please upload a valid .csv or .vcf file." });
      }
    };

    reader.readAsText(file);
    e.target.value = "";
  };

  // Parse pasted lines: "Name, Phone, Email(optional)" or "Name | Phone"
  const handleParsePaste = () => {
    setStatusMessage(null);
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setStatusMessage({ type: "error", text: "Paste one contact per line, e.g. Ravi Kumar, +919876543210." });
      return;
    }

    const parsed: ParsedContact[] = [];
    lines.forEach((line, idx) => {
      const parts = line.includes("|") ? line.split("|").map((p) => p.trim()) : parseCsvLine(line);
      if (parts.length === 1) {
        const rawPhone = parts[0];
        const valid = isPhoneValid(rawPhone);
        parsed.push({
          id: `paste-${idx}-${Date.now()}`,
          first_name: `Contact ${idx + 1}`,
          last_name: "",
          name: `Contact ${idx + 1}`,
          phone: rawPhone,
          selected: valid,
          isValidPhone: valid,
        });
        return;
      }

      const split = splitName(parts[0] || `Contact ${idx + 1}`);
      const phone = parts[1] || "";
      const email = parts[2] ? sanitizeOptionalEmail(parts[2]) : undefined;
      const valid = isPhoneValid(phone);
      parsed.push({
        id: `paste-${idx}-${Date.now()}`,
        first_name: split.first || `Contact ${idx + 1}`,
        last_name: split.last,
        name: split.full || `Contact ${idx + 1}`,
        phone,
        email,
        selected: valid,
        isValidPhone: valid,
      });
    });

    if (parsed.length === 0) {
      setStatusMessage({ type: "error", text: "Could not detect any contacts from the pasted text." });
      return;
    }

    setSelectedContacts(parsed);
    setStatusMessage({
      type: "info",
      text: `Parsed ${parsed.length} contact${parsed.length === 1 ? "" : "s"}. Review and confirm import below.`
    });
  };

  const toggleSelectAll = () => {
    const selectable = selectedContacts.filter((c) => c.isValidPhone);
    const allSelected = selectable.length > 0 && selectable.every((c) => c.selected);
    setSelectedContacts(
      selectedContacts.map((c) => (c.isValidPhone ? { ...c, selected: !allSelected } : c))
    );
  };

  const toggleContact = (id: string) => {
    setSelectedContacts(
      selectedContacts.map((c) =>
        c.id === id && c.isValidPhone ? { ...c, selected: !c.selected } : c
      )
    );
  };

  const handleExecuteImport = async () => {
    const toImport = selectedContacts.filter((c) => c.selected && c.isValidPhone);
    if (toImport.length === 0) {
      setStatusMessage({ type: "error", text: "Please select at least one valid contact to import." });
      return;
    }

    setIsImporting(true);
    setStatusMessage(null);

    const payload = toImport.map((c) => ({
      first_name: c.first_name,
      last_name: c.last_name,
      name: c.name || `${c.first_name} ${c.last_name}`.trim(),
      phone: c.phone,
      email: c.email || null,
      company: c.company || null,
      country: "India",
      country_calling_code: "+91",
      preferred_language: "en",
      private_contact: false,
    }));

    try {
      const res = await api.bulkImportContacts(payload);
      onImportComplete(res.imported_count, res.skipped_duplicates_count);
      onClose();
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err.message || "Failed to import contacts. Please verify phone number formats."
      });
    } finally {
      setIsImporting(false);
    }
  };

  const selectedCount = selectedContacts.filter((c) => c.selected && c.isValidPhone).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="glass-card max-w-xl w-full max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 dark:border-slate-800 shadow-glow relative overflow-hidden bg-white dark:bg-slate-900">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 flex items-center justify-center shadow-xs">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white leading-tight">
                Share All Contact List
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isSupported
                  ? "Share contacts directly from your phone, upload Google/iPhone .vcf/.csv, or paste your full list."
                  : "Upload a phone/Google Contacts export (.vcf or .csv) or paste your full contact list below."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {statusMessage && (
            <div
              className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2.5 ${
                statusMessage.type === "error"
                  ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:border-rose-900 dark:text-rose-300"
                  : statusMessage.type === "success"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-900 dark:text-emerald-300"
                  : "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:border-blue-900 dark:text-blue-300"
              }`}
            >
              {statusMessage.type === "error" ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Native Mobile Device Contact Picker (only shown when supported by browser) */}
          {isSupported && (
            <div className="p-4 rounded-2xl border border-brand-200/80 dark:border-brand-800/60 bg-brand-50/40 dark:bg-brand-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-brand-600 dark:text-brand-400">
                  <Smartphone className="w-4 h-4" />
                  <p className="text-xs font-bold text-slate-900 dark:text-white">Device Contact Picker</p>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Select contacts directly from your phone&apos;s address book.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSelectFromDevice}
                className="py-2 px-4 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all flex items-center justify-center gap-1.5 shrink-0"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Choose Contacts</span>
              </button>
            </div>
          )}

          {/* Desktop & Universal Import Switcher */}
          <div className="flex items-center gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/60">
            <button
              type="button"
              onClick={() => setActiveMode("file")}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                activeMode === "file"
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>CSV / vCard Upload</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveMode("paste")}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all ${
                activeMode === "paste"
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-brand-600" />
              <span>Quick Paste</span>
            </button>
          </div>

          {activeMode === "file" ? (
            <div className="p-5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/30 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    Upload Contacts File (.csv or .vcf)
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Supports spreadsheets (Name, Phone, Email) and phone vCard exports.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample CSV</span>
                </button>
              </div>

              <label className="w-full py-3 px-4 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer text-center flex items-center justify-center gap-2 shadow-xs transition-all">
                <Upload className="w-4 h-4 text-brand-500" />
                <span>Select CSV or vCard (.vcf) File</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv,.vcf,text/vcard,text/x-vcard"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          ) : (
            <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-3">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Paste Contacts List
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  One contact per line: <code className="font-mono">Name, Phone, Email (optional)</code>
                </p>
              </div>
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={"Ananya Sharma, +919876543210, ananya@example.com\nRavi Kumar, 9876500111"}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 outline-none resize-none"
              />
              <button
                type="button"
                onClick={handleParsePaste}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-brand-600 dark:hover:bg-brand-500 transition-colors"
              >
                Preview Contacts
              </button>
            </div>
          )}

          {/* Selected Contacts Preview */}
          {selectedContacts.length > 0 && (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="text-xs font-bold text-brand-600 hover:text-brand-700 flex items-center gap-1"
                >
                  {selectedCount > 0 && selectedCount === selectedContacts.filter((c) => c.isValidPhone).length ? (
                    <CheckSquare className="w-4 h-4" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                  <span>
                    {selectedCount} of {selectedContacts.length} Selected
                  </span>
                </button>
                <span className="text-[11px] text-slate-400">
                  Duplicates are skipped automatically
                </span>
              </div>

              <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                {selectedContacts.map((contact) => (
                  <div
                    key={contact.id}
                    onClick={() => toggleContact(contact.id)}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 transition-all ${
                      !contact.isValidPhone
                        ? "bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/50 opacity-75 cursor-not-allowed"
                        : contact.selected
                        ? "bg-brand-50/50 dark:bg-brand-950/40 border-brand-300 dark:border-brand-800 cursor-pointer"
                        : "bg-white dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 opacity-60 cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="text-brand-600">
                        {contact.selected && contact.isValidPhone ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {contact.name}
                        </p>
                        <p className={`text-[11px] font-mono ${contact.isValidPhone ? "text-slate-500" : "text-rose-600"}`}>
                          {contact.phone} {!contact.isValidPhone && "(Invalid phone number)"}
                        </p>
                      </div>
                    </div>

                    {contact.email && (
                      <span className="text-[10px] text-slate-400 truncate hidden sm:inline">
                        {contact.email}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/60 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleExecuteImport}
            disabled={isImporting || selectedCount === 0}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-50 transition-all flex items-center gap-2"
          >
            {isImporting ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Importing...</span>
              </>
            ) : (
              <span>Share &amp; Save Selected ({selectedCount})</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
