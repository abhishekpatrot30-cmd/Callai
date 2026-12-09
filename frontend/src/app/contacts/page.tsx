"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import {
  Users,
  Search,
  Plus,
  Phone,
  Mail,
  Building,
  MapPin,
  Lock,
  Unlock,
  Trash2,
  Edit2,
  Eye,
  CheckCircle2,
  AlertCircle,
  X,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  RefreshCw,
  PhoneCall,
  Upload,
  ArrowUpDown,
  Copy,
  Check,
  LayoutGrid,
  Table as TableIcon,
  Bot
} from "lucide-react";
import { api } from "@/lib/api";
import EmptyState from "@/components/EmptyState";
import ContactFormModal, { ContactFormData } from "@/components/ContactFormModal";
import DeviceContactImportModal from "@/components/DeviceContactImportModal";
import ContactPermissionModal, { getContactPermissionAckKey } from "@/components/ContactPermissionModal";

interface SharedProfile {
  full_name: string;
  preferred_language: string;
  is_registered: boolean;
}

interface ContactItem {
  id: number;
  contact_id?: number;
  user_id: number;
  first_name?: string | null;
  last_name?: string | null;
  name: string;
  full_name?: string;
  phone: string;
  phone_number?: string;
  email?: string | null;
  country_calling_code?: string;
  company?: string | null;
  organization?: string | null;
  country?: string | null;
  street_address?: string | null;
  city?: string | null;
  zip_code?: string | null;
  relationship_type?: string;
  preferred_language: string;
  inbound_handling?: "default" | "ai_speak" | "forward_owner" | "voicemail";
  notes?: string | null;
  private_contact: boolean;
  created_at: string;
  updated_at: string;
  shared_profile?: SharedProfile | null;
}

export default function ContactsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [totalDbCount, setTotalDbCount] = useState(0);
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 9;

  // Modals
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<ContactFormData | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [pendingPermissionTarget, setPendingPermissionTarget] = useState<"add" | "share" | null>(null);
  const [permissionsAcked, setPermissionsAcked] = useState(false);
  const [emailDetailsPanel, setEmailDetailsPanel] = useState<{
    email: string;
    loading: boolean;
    contacts: ContactItem[];
    sharedUser: any | null;
  } | null>(null);
  const [viewingContact, setViewingContact] = useState<ContactItem | null>(null);
  const [deletingContact, setDeletingContact] = useState<ContactItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const [statusNotification, setStatusNotification] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const loadContacts = useCallback(async (overrideSearch?: string) => {
    if (!user) return;
    const activeSearch = overrideSearch !== undefined ? overrideSearch.trim() : debouncedSearch;
    setIsLoading(true);
    setLoadError(null);
    try {
      const [data, countRes] = await Promise.all([
        api.listContacts(
          activeSearch || undefined,
          0,
          500,
          sortBy,
          sortOrder
        ),
        activeSearch ? Promise.resolve(null) : api.getContactsCount().catch(() => ({ total: 0 })),
      ]);
      setContacts(data || []);
      if (countRes && typeof countRes.total === "number") {
        setTotalDbCount(countRes.total);
      } else if (!activeSearch) {
        setTotalDbCount(data ? data.length : 0);
      }
      setCurrentPage(1);
    } catch (e: any) {
      if (e?.status === 401) {
        router.push("/login");
        return;
      }
      setLoadError(e.message || "Failed to load contacts from the database. Please verify your connection.");
    } finally {
      setIsLoading(false);
    }
  }, [user, debouncedSearch, sortBy, sortOrder, router]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadContacts();
    }
  }, [user, authLoading, router, loadContacts]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (user) {
      setDebouncedSearch(search.trim());
      loadContacts(search);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined" && user) {
      const ack = localStorage.getItem(getContactPermissionAckKey(user.id)) === "granted";
      setPermissionsAcked(ack && Boolean(user.allow_profile_sharing));
    }
  }, [user]);

  useEffect(() => {
    if (!user || !user.allow_profile_sharing) {
      setEmailDetailsPanel(null);
      return;
    }
    const clean = debouncedSearch.trim().toLowerCase();
    const emailRegex = /^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/;
    if (!clean || !emailRegex.test(clean)) {
      setEmailDetailsPanel(null);
      return;
    }
    let cancelled = false;
    setEmailDetailsPanel({ email: clean, loading: true, contacts: [], sharedUser: null });
    api
      .findContactsByEmail(clean)
      .then((res) => {
        if (cancelled) return;
        setEmailDetailsPanel({
          email: clean,
          loading: false,
          contacts: Array.isArray(res?.contacts) ? res.contacts : [],
          sharedUser: res?.shared_user || null,
        });
      })
      .catch(() => {
        if (!cancelled) setEmailDetailsPanel(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, debouncedSearch]);

  const shouldPromptPermissionFirst = () => {
    if (typeof window === "undefined") return false;
    const ack = localStorage.getItem(getContactPermissionAckKey(user?.id)) === "granted";
    return totalDbCount === 0 || !ack || !user?.allow_profile_sharing;
  };

  const openAddModal = () => {
    if (shouldPromptPermissionFirst() && !permissionsAcked) {
      setPendingPermissionTarget("add");
      setIsPermissionModalOpen(true);
      return;
    }
    setEditingContact(null);
    setIsFormModalOpen(true);
  };

  const openShareListModal = () => {
    if (shouldPromptPermissionFirst() && !permissionsAcked) {
      setPendingPermissionTarget("share");
      setIsPermissionModalOpen(true);
      return;
    }
    setIsImportModalOpen(true);
  };

  const openEditModal = (contact: ContactItem) => {
    setEditingContact({
      id: contact.id,
      first_name: contact.first_name || "",
      last_name: contact.last_name || "",
      name: contact.name,
      phone: contact.phone,
      country_calling_code: contact.country_calling_code || "+91",
      email: contact.email || "",
      company: contact.company || contact.organization || "",
      country: contact.country || "India",
      street_address: contact.street_address || "",
      city: contact.city || "",
      zip_code: contact.zip_code || "",
      notes: contact.notes || "",
      private_contact: contact.private_contact,
      preferred_language: contact.preferred_language || "en",
      inbound_handling: contact.inbound_handling || "default",
    });
    setIsFormModalOpen(true);
  };

  const handleSaveSuccess = (savedContact: any) => {
    const isEdit = Boolean(editingContact?.id);
    setStatusNotification({
      type: "success",
      text: isEdit
        ? `Contact "${savedContact.name}" updated successfully.`
        : `Contact "${savedContact.name}" added successfully to your account.`,
    });
    loadContacts();
    setTimeout(() => setStatusNotification(null), 5000);
  };

  const confirmDelete = async () => {
    if (!deletingContact) return;
    setIsDeleting(true);
    try {
      await api.deleteContact(deletingContact.id);
      setStatusNotification({
        type: "success",
        text: `Contact "${deletingContact.name}" was permanently deleted.`,
      });
      setDeletingContact(null);
      loadContacts();
      setTimeout(() => setStatusNotification(null), 5000);
    } catch (e: any) {
      setStatusNotification({
        type: "error",
        text: e.message || "Failed to delete contact.",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCopyPhone = (id: number, phoneStr: string) => {
    navigator.clipboard.writeText(phoneStr);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleToggleAiSpeak = async (contact: ContactItem) => {
    const nextMode = contact.inbound_handling === "ai_speak" ? "default" : "ai_speak";
    try {
      const updated = await api.updateContact(contact.id, { inbound_handling: nextMode });
      setContacts((prev) =>
        prev.map((item) => (item.id === contact.id ? { ...item, inbound_handling: updated.inbound_handling } : item))
      );
      if (viewingContact?.id === contact.id) {
        setViewingContact({ ...viewingContact, inbound_handling: updated.inbound_handling });
      }
      setStatusNotification({
        type: "success",
        text:
          nextMode === "ai_speak"
            ? `AI Assistant will now receive calls from "${contact.name}" and speak with them automatically.`
            : `"${contact.name}" switched back to your line default inbound mode.`,
      });
      setTimeout(() => setStatusNotification(null), 5000);
    } catch (e: any) {
      setStatusNotification({
        type: "error",
        text: e.message || "Could not update inbound AI mode for contact.",
      });
    }
  };

  const handleImportComplete = (importedCount: number, skippedCount: number) => {
    setStatusNotification({
      type: "success",
      text: `Successfully imported ${importedCount} contact${
        importedCount === 1 ? "" : "s"
      }.${skippedCount > 0 ? ` (${skippedCount} duplicates skipped)` : ""}`,
    });
    loadContacts();
    setTimeout(() => setStatusNotification(null), 6000);
  };

  // Pagination calculation
  const totalPages = Math.ceil(contacts.length / pageSize) || 1;
  const paginatedContacts = contacts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  if (authLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Checking authentication...</p>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-slate-200/80 dark:border-slate-800/80">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Contacts
            </h1>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
              {search
                ? `${contacts.length} Filtered`
                : `${totalDbCount} ${totalDbCount === 1 ? "Contact" : "Contacts"}`}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage your personal verified contact directory with international phone normalization and privacy protection.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5 self-start sm:self-center flex-wrap">
          <button
            type="button"
            onClick={() => {
              setPendingPermissionTarget(null);
              setIsPermissionModalOpen(true);
            }}
            className={`flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border transition-all ${
              permissionsAcked
                ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                : "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{permissionsAcked ? "Permissions Allowed" : "Allow Settings"}</span>
          </button>

          <button
            onClick={openShareListModal}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-xs transition-all"
          >
            <Upload className="w-3.5 h-3.5 text-brand-500" />
            <span>Share All Contacts</span>
          </button>

          <button
            onClick={openAddModal}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Add Contact</span>
          </button>
        </div>
      </div>

      {/* Status Notification Banner */}
      {statusNotification && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between gap-2.5 transition-all ${
            statusNotification.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusNotification.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span className="font-semibold">{statusNotification.text}</span>
          </div>
          <button
            onClick={() => setStatusNotification(null)}
            className="p-1 rounded-lg hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search and Sorting Controls */}
      <div className="glass-card p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800/80 shadow-xs flex flex-col md:flex-row items-center justify-between gap-3">
        <form onSubmit={handleSearchSubmit} className="relative w-full md:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, phone, email, or company..."
            className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-brand-500 outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>

        {user?.email && (
          <button
            type="button"
            onClick={() =>
              setSearch((prev) =>
                prev.trim().toLowerCase() === user.email.toLowerCase() ? "" : user.email
              )
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors shrink-0 ${
              search.trim().toLowerCase() === user.email.toLowerCase()
                ? "bg-brand-600 text-white border-brand-600"
                : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-brand-500"
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>My Email Numbers</span>
          </button>
        )}

        <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[11px] text-slate-400 font-bold uppercase tracking-wider hidden sm:inline">
              Sort by:
            </span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 font-medium focus:ring-2 focus:ring-brand-500 outline-none"
            >
              <option value="name">Name</option>
              <option value="created_at">Date Added</option>
              <option value="company">Company</option>
            </select>

            <button
              onClick={() => setSortOrder(sortOrder === "asc" ? "desc" : "asc")}
              className="p-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 transition-colors"
              title={`Sort order: ${sortOrder.toUpperCase()}`}
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={() => loadContacts()}
            className="p-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 transition-colors"
            title="Refresh contacts"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {/* View Mode Toggle: Grid vs Table */}
          <div className="flex items-center rounded-xl border border-slate-300 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === "grid"
                  ? "bg-brand-50 text-brand-600 dark:bg-brand-950 dark:text-brand-300 font-bold"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
              title="Grid Cards View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === "table"
                  ? "bg-brand-50 text-brand-600 dark:bg-brand-950 dark:text-brand-300 font-bold"
                  : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              }`}
              title="Table View"
            >
              <TableIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Automatic Email-Based Contact Details Panel (shown after Settings permission is granted) */}
      {debouncedSearch.includes("@") && !user?.allow_profile_sharing && (
        <div className="glass-card p-4 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <span>
            Allow <strong>Email-Based Contact Lookup &amp; Profile Sharing</strong> in Settings to automatically display all saved contact details for this email.
          </span>
          <Link
            href="/settings"
            className="px-3.5 py-1.5 rounded-xl font-bold bg-amber-600 text-white hover:bg-amber-500 transition-colors"
          >
            Open Settings
          </Link>
        </div>
      )}

      {emailDetailsPanel && (
        <div className="glass-card p-5 rounded-3xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {emailDetailsPanel.loading
                  ? `Loading contact details for ${emailDetailsPanel.email}...`
                  : `All Contact Details Linked to ${emailDetailsPanel.email} (${emailDetailsPanel.contacts.length})`}
              </h2>
            </div>
            {emailDetailsPanel.sharedUser && (
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200">
                Profile: {emailDetailsPanel.sharedUser.full_name}
                {emailDetailsPanel.sharedUser.phone ? ` • ${emailDetailsPanel.sharedUser.phone}` : ""}
              </span>
            )}
          </div>

          {!emailDetailsPanel.loading && emailDetailsPanel.contacts.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {emailDetailsPanel.contacts.map((item) => (
                <div
                  key={`email-det-${item.id}`}
                  className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/60 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{item.name}</span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{item.phone}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {[
                      item.company || item.organization,
                      item.city,
                      item.country,
                      `Lang: ${(item.preferred_language || "en").toUpperCase()}`,
                      item.relationship_type,
                    ]
                      .filter(Boolean)
                      .join(" • ")}
                  </p>
                  {item.street_address && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.street_address}</p>
                  )}
                  {item.notes && (
                    <p className="text-[11px] italic text-slate-600 dark:text-slate-300">Note: {item.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <div className="glass-card p-6 rounded-3xl border border-slate-200/90 dark:border-slate-800/80 shadow-card">
        {/* Loading Skeletons */}
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/40 dark:bg-slate-900/30 space-y-3 animate-pulse"
              >
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-xl bg-slate-200 dark:bg-slate-800" />
                  <div className="w-16 h-4 bg-slate-200 dark:bg-slate-800 rounded-md" />
                </div>
                <div className="w-32 h-4 bg-slate-200 dark:bg-slate-800 rounded-md" />
                <div className="w-24 h-3 bg-slate-100 dark:bg-slate-800/60 rounded-md" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          /* Error State with Retry */
          <div className="py-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Connection Error</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">{loadError}</p>
            <button
              onClick={() => loadContacts()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 shadow-glow transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Connection</span>
            </button>
          </div>
        ) : contacts.length === 0 ? (
          /* Empty State (Per Prompt Requirement) */
          <EmptyState
            icon={Users}
            title={search ? "No matching contacts found" : "Your contacts list is empty."}
            description={
              search
                ? `No contacts matched "${search}". Try searching for another name or number.`
                : "Add your first contact to start using CallMate AI."
            }
            actionText="Add Contact"
            onActionClick={openAddModal}
          />
        ) : (
          /* Contacts Display (Grid or Table) */
          <>
            {viewMode === "grid" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {paginatedContacts.map((c) => {
                  const displayName = c.name || `${c.first_name || ""} ${c.last_name || ""}`.trim() || "Contact";
                  const displayCompany = c.company || c.organization;
                  const displayLocation = [c.city, c.country].filter(Boolean).join(", ");

                  return (
                    <div
                      key={c.id}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/60 dark:bg-slate-900/40 hover:border-brand-300 dark:hover:border-brand-700 hover:shadow-xs transition-all flex flex-col justify-between group"
                    >
                      <div>
                        {/* Top Row: Avatar, Name, and Actions */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-brand-600 via-indigo-600 to-purple-600 text-white flex items-center justify-center text-sm font-bold shadow-xs shrink-0">
                              {displayName.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                <span className="truncate">{displayName}</span>
                                {c.private_contact && (
                                  <span title="Private Contact" className="text-purple-500 shrink-0">
                                    <Lock className="w-3.5 h-3.5" />
                                  </span>
                                )}
                                {c.shared_profile && (
                                  <span
                                    title={`Verified CallMate Member: ${c.shared_profile.full_name}`}
                                    className="text-emerald-500 shrink-0"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                  </span>
                                )}
                              </h3>

                              {displayCompany ? (
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 font-medium mt-0.5 truncate">
                                  <Building className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{displayCompany}</span>
                                </p>
                              ) : displayLocation ? (
                                <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                                  <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{displayLocation}</span>
                                </p>
                              ) : (
                                <p className="text-[11px] text-slate-400 capitalize">
                                  {c.relationship_type || "Personal"}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Top Card Actions */}
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              onClick={() => setViewingContact(c)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              title="View Contact Details"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => openEditModal(c)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              title="Edit Contact"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setDeletingContact(c)}
                              className="p-1.5 rounded-lg text-rose-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                              title="Delete Contact"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Phone & Email Info */}
                        <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                          <div className="flex items-center justify-between">
                            <p className="flex items-center gap-1.5 font-mono font-medium">
                              <Phone className="w-3.5 h-3.5 text-brand-500" />
                              <span>{c.phone}</span>
                            </p>
                            <button
                              onClick={() => handleCopyPhone(c.id, c.phone)}
                              className="text-slate-400 hover:text-slate-600 p-1"
                              title="Copy Phone Number"
                            >
                              {copiedId === c.id ? (
                                <Check className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>

                          {c.email && (
                            <p className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{c.email}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Bottom Row: Inbound AI Mode + Date & Schedule Call Button */}
                      <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800/60 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <button
                          type="button"
                          onClick={() => handleToggleAiSpeak(c)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                            c.inbound_handling === "ai_speak"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                              : "bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800/60 dark:text-slate-400 dark:border-slate-700 hover:border-brand-400"
                          }`}
                          title="Toggle AI Assistant answering & speaking when this contact calls"
                        >
                          <Bot className="w-3 h-3" />
                          <span>{c.inbound_handling === "ai_speak" ? "AI Receive & Speak: ON" : "AI Speak: Line Default"}</span>
                        </button>
                        <Link
                          href={`/schedules?contact_id=${c.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 transition-colors"
                        >
                          <PhoneCall className="w-3 h-3" />
                          <span>Schedule Call</span>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Table View */
              <div className="overflow-x-auto -mx-6 sm:mx-0">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 font-semibold uppercase text-[10px] tracking-wider">
                      <th className="py-3 px-4">Contact</th>
                      <th className="py-3 px-4">Phone</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Company</th>
                      <th className="py-3 px-4">City / Country</th>
                      <th className="py-3 px-4">Added</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {paginatedContacts.map((c) => {
                      const displayName = c.name || `${c.first_name || ""} ${c.last_name || ""}`.trim() || "Contact";
                      const displayCompany = c.company || c.organization || "-";
                      const displayLocation = [c.city, c.country].filter(Boolean).join(", ") || "-";

                      return (
                        <tr key={c.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
                                {displayName.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                  <span>{displayName}</span>
                                  {c.private_contact && (
                                    <span title="Private Contact" className="text-purple-500 shrink-0">
                                      <Lock className="w-3 h-3" />
                                    </span>
                                  )}
                                  {c.shared_profile && (
                                    <span title={`Verified CallMate Member: ${c.shared_profile.full_name}`} className="text-emerald-500 shrink-0">
                                      <ShieldCheck className="w-3 h-3" />
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono font-medium text-slate-700 dark:text-slate-300">
                            <div className="flex items-center gap-1.5">
                              <span>{c.phone}</span>
                              <button
                                onClick={() => handleCopyPhone(c.id, c.phone)}
                                className="text-slate-400 hover:text-slate-600 p-0.5"
                                title="Copy Phone Number"
                              >
                                {copiedId === c.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                            {c.email || "-"}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                            {displayCompany}
                          </td>
                          <td className="py-3.5 px-4 text-slate-500">
                            {displayLocation}
                          </td>
                          <td className="py-3.5 px-4 text-slate-400">
                            {new Date(c.created_at).toLocaleDateString("en-IN")}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Link
                                href={`/schedules?contact_id=${c.id}`}
                                className="p-1.5 rounded-lg text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/50"
                                title="Schedule Call"
                              >
                                <PhoneCall className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                onClick={() => setViewingContact(c)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="View Details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => openEditModal(c)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Edit Contact"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setDeletingContact(c)}
                                className="p-1.5 rounded-lg text-rose-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                title="Delete Contact"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-6 border-t border-slate-200 dark:border-slate-800 text-xs mt-6">
                <span className="text-slate-500">
                  Showing {(currentPage - 1) * pageSize + 1} to{" "}
                  {Math.min(currentPage * pageSize, contacts.length)} of {contacts.length} contacts
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Previous
                  </button>
                  <button
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold transition-colors"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Add / Edit Contact Modal */}
      <ContactFormModal
        isOpen={isFormModalOpen}
        onClose={() => setIsFormModalOpen(false)}
        onSaveSuccess={handleSaveSuccess}
        initialData={editingContact}
      />

      {/* Device Contact Import Modal */}
      <DeviceContactImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportComplete={handleImportComplete}
      />

      {/* First-Contact & Settings Permission Prompt */}
      <ContactPermissionModal
        isOpen={isPermissionModalOpen}
        onClose={() => {
          setIsPermissionModalOpen(false);
          setPendingPermissionTarget(null);
        }}
        onApproved={() => {
          setPermissionsAcked(true);
          const next = pendingPermissionTarget;
          setPendingPermissionTarget(null);
          if (next === "add") {
            setEditingContact(null);
            setIsFormModalOpen(true);
          } else if (next === "share") {
            setIsImportModalOpen(true);
          }
          setStatusNotification({
            type: "success",
            text: "Settings & AI permissions granted and saved to your account.",
          });
        }}
      />

      {/* Detailed Contact Profile View Modal */}
      {viewingContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="glass-card max-w-md w-full p-6 relative space-y-4 border border-slate-200 dark:border-slate-800 shadow-glow bg-white dark:bg-slate-900 rounded-3xl">
            <button
              onClick={() => setViewingContact(null)}
              className="absolute top-4 right-4 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-brand-600 to-indigo-600 text-white flex items-center justify-center text-lg font-bold shadow-glow">
                {viewingContact.name?.charAt(0)?.toUpperCase() || "C"}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span>{viewingContact.name}</span>
                  {viewingContact.private_contact && (
                    <span title="Private Contact" className="text-purple-500">
                      <Lock className="w-4 h-4" />
                    </span>
                  )}
                  {viewingContact.shared_profile && (
                    <span title="Verified CallMate user" className="text-emerald-500">
                      <ShieldCheck className="w-4 h-4" />
                    </span>
                  )}
                </h3>
                {(viewingContact.company || viewingContact.organization) && (
                  <p className="text-xs text-slate-500">
                    {viewingContact.company || viewingContact.organization}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Phone Number:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{viewingContact.phone}</span>
              </div>
              {viewingContact.email && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Email:</span>
                  <span className="text-slate-900 dark:text-white">{viewingContact.email}</span>
                </div>
              )}
              {viewingContact.country && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Country:</span>
                  <span className="text-slate-900 dark:text-white">{viewingContact.country}</span>
                </div>
              )}
              {viewingContact.city && (
                <div className="flex justify-between">
                  <span className="text-slate-500">City / ZIP:</span>
                  <span className="text-slate-900 dark:text-white">
                    {[viewingContact.city, viewingContact.zip_code].filter(Boolean).join(" - ")}
                  </span>
                </div>
              )}
              {viewingContact.street_address && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Address:</span>
                  <span className="text-slate-900 dark:text-white text-right max-w-xs">{viewingContact.street_address}</span>
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-slate-500">When They Call Me:</span>
                <button
                  type="button"
                  onClick={() => handleToggleAiSpeak(viewingContact)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                    viewingContact.inbound_handling === "ai_speak"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                      : "bg-white text-slate-600 border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700 hover:border-brand-400"
                  }`}
                >
                  <Bot className="w-3 h-3" />
                  <span>
                    {viewingContact.inbound_handling === "ai_speak"
                      ? "Receive & AI Speaks: ON"
                      : viewingContact.inbound_handling === "voicemail"
                      ? "Direct Voicemail"
                      : viewingContact.inbound_handling === "forward_owner"
                      ? "Ring Me First"
                      : "Follow Line Default (Click to Enable AI)"}
                  </span>
                </button>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Privacy Status:</span>
                <span className={`font-semibold ${viewingContact.private_contact ? "text-purple-600" : "text-emerald-600"}`}>
                  {viewingContact.private_contact ? "Private Contact" : "Standard Contact"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Created:</span>
                <span className="text-slate-600 dark:text-slate-400">
                  {new Date(viewingContact.created_at).toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            {viewingContact.notes && (
              <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40 text-xs space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Notes:</span>
                <p className="text-slate-700 dark:text-slate-300 italic">{viewingContact.notes}</p>
              </div>
            )}

            <div className="pt-2 flex items-center justify-between">
              <Link
                href={`/schedules?contact_id=${viewingContact.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Schedule Call</span>
              </Link>
              <button
                onClick={() => setViewingContact(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deletingContact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="glass-card max-w-sm w-full p-6 relative space-y-4 border border-rose-200 dark:border-rose-900/50 shadow-glow bg-white dark:bg-slate-900 rounded-3xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Delete Contact?</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Are you sure you want to delete <strong>{deletingContact.name}</strong> ({deletingContact.phone})?
                This action is permanent and cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                onClick={() => setDeletingContact(null)}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 shadow-sm disabled:opacity-50 flex items-center gap-1.5 transition-colors"
              >
                {isDeleting ? "Deleting..." : "Delete Contact"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
