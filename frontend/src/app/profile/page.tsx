"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  User,
  Mail,
  Phone,
  Languages,
  Globe,
  Shield,
  CheckCircle2,
  AlertCircle,
  Save,
  LogOut,
  Download,
  KeyRound,
  Trash2,
  Bell,
  Clock,
  HelpCircle,
  Info,
  CreditCard
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";

export default function ProfilePage() {
  const { user, isLoading: authLoading, refreshProfile, logout } = useAuth();
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [preferredLanguage, setPreferredLanguage] = useState("en");
  const [preferredVoice, setPreferredVoice] = useState("alloy");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [notifications, setNotifications] = useState({
    email: true,
    sms: false,
    in_app: true
  });

  // Password change state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  // Account deletion state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [activeTab, setActiveTab] = useState<"profile" | "language" | "notifications" | "security" | "support" | "about">("profile");
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (user) {
      setFullName(user.full_name || "");
      setPhone(user.phone || "");
      setPreferredLanguage(user.preferred_language || "en");
      setPreferredVoice(user.preferred_voice || "alloy");
      setTimezone("Asia/Kolkata");
      if (user.notification_preferences) {
        try {
          const parsed = typeof user.notification_preferences === "string" 
            ? JSON.parse(user.notification_preferences)
            : user.notification_preferences;
          setNotifications({
            email: parsed.email ?? true,
            sms: parsed.sms ?? false,
            in_app: parsed.in_app ?? true
          });
        } catch {
          // Keep defaults
        }
      }
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
    }
  }, [user, authLoading, router]);

  const handleSubmitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMessage(null);

    try {
      await api.updateProfile({
        full_name: fullName,
        phone: phone || null,
        preferred_language: preferredLanguage,
        preferred_voice: preferredVoice,
        timezone: "Asia/Kolkata",
        notification_preferences: JSON.stringify(notifications)
      });
      await refreshProfile();
      setStatusMessage({ type: "success", text: "Profile details updated successfully!" });
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to update profile." });
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportData = async () => {
    setIsExporting(true);
    setStatusMessage(null);

    try {
      const data = await api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `callmate_ai_data_export_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatusMessage({ type: "success", text: "Complete data archive downloaded successfully." });
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to export data." });
    } finally {
      setIsExporting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setStatusMessage({ type: "error", text: "New passwords do not match." });
      return;
    }
    if (newPassword.length < 6) {
      setStatusMessage({ type: "error", text: "Password must be at least 6 characters long." });
      return;
    }

    setIsChangingPassword(true);
    setStatusMessage(null);

    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setStatusMessage({ type: "success", text: "Password changed successfully!" });
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to change password." });
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletePassword) {
      setStatusMessage({ type: "error", text: "Please enter your password to confirm deletion." });
      return;
    }

    setIsDeletingAccount(true);
    setStatusMessage(null);

    try {
      await api.deleteAccount({ password: deletePassword });
      logout();
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to delete account." });
      setIsDeletingAccount(false);
    }
  };

  const formatCreationDate = (dateStr?: string) => {
    if (!dateStr) return "N/A";
    try {
      return new Date(dateStr).toLocaleDateString("en-IN", {
        month: "long",
        day: "numeric",
        year: "numeric"
      });
    } catch {
      return dateStr;
    }
  };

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
    <div className="space-y-8 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
          <User className="w-7 h-7 text-brand-500" />
          Profile & Account Settings
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
          Manage your personal details, language preferences, notification alerts, and account security.
        </p>
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          {statusMessage.type === "success" ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Profile & Settings Two Column Tabbed Layout */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
        {/* Left Navigation Tabs (4 cols) */}
        <div className="md:col-span-4 glass-card p-3 space-y-1">
          {[
            { id: "profile", label: "Personal Details", icon: User },
            { id: "language", label: "Language & Region", icon: Languages },
            { id: "notifications", label: "Notifications", icon: Bell },
            { id: "security", label: "Privacy & Security", icon: Shield },
            { id: "support", label: "Help & Support", icon: HelpCircle },
            { id: "about", label: "About CallMate AI", icon: Info },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                  isActive
                    ? "bg-brand-600 text-white shadow-glow"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              onClick={logout}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Log Out of Workspace
            </button>
          </div>
        </div>

        {/* Right Content Pane (8 cols) */}
        <div className="md:col-span-8 space-y-6">
          {/* TAB 1: PERSONAL DETAILS */}
          {activeTab === "profile" && (
            <div className="glass-card p-6 space-y-6">
              <div className="flex items-center gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-brand-600 to-indigo-600 text-white flex items-center justify-center text-2xl font-bold shadow-glow">
                  {user?.full_name?.charAt(0) || "U"}
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {user?.full_name}
                  </h2>
                  <p className="text-xs text-slate-500">{user?.email}</p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-md bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
                      {user?.role}
                    </span>
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      {user?.status}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Member since {formatCreationDate(user?.created_at)}
                    </span>
                  </div>
                </div>
              </div>

              <form onSubmit={handleSubmitProfile} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none font-medium"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Email Address
                    </label>
                    {user?.email_verified ? (
                      <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Email Verified
                      </span>
                    ) : (
                      <a href={`/verify-email?email=${encodeURIComponent(user?.email || "")}`} className="text-[10px] font-bold text-amber-600 dark:text-amber-400 underline hover:text-amber-500">
                        Verify Email (OTP) →
                      </a>
                    )}
                  </div>
                  <input
                    type="email"
                    disabled
                    value={user?.email || ""}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 text-xs text-slate-500 cursor-not-allowed font-medium"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Verified account identity cannot be changed directly.</p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Phone Number (+91)
                    </label>
                    {user?.phone_verified ? (
                      <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Phone Verified
                      </span>
                    ) : user?.phone ? (
                      <a href={`/verify-phone?phone=${encodeURIComponent(user.phone)}`} className="text-[10px] font-bold text-amber-600 dark:text-amber-400 underline hover:text-amber-500">
                        Verify Mobile OTP →
                      </a>
                    ) : (
                      <span className="text-[10px] text-slate-400">Add phone to verify</span>
                    )}
                  </div>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+919876543210"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none font-medium"
                  />
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-50 transition-all flex items-center gap-2"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSaving ? "Saving Changes..." : "Save Profile Details"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 2: LANGUAGE & REGION */}
          {activeTab === "language" && (
            <div className="glass-card p-6 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white pb-2 border-b border-slate-200 dark:border-slate-800">
                Language & Regional Settings
              </h3>
              <form onSubmit={handleSubmitProfile} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Preferred Spoken Language for Calls
                  </label>
                  <select
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none font-medium"
                  >
                    <option value="en">English (India)</option>
                    <option value="hi">हिंदी (Hindi)</option>
                    <option value="kn">ಕನ್ನಡ (Kannada)</option>
                    <option value="ta">தமிழ் (Tamil)</option>
                    <option value="te">తెలుగు (Telugu)</option>
                    <option value="ml">മലയാളം (Malayalam)</option>
                    <option value="mr">मराठी (Marathi)</option>
                    <option value="bn">বাংলা (Bengali)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Preferred Voice Model for Outbound Calls
                  </label>
                  <select
                    value={preferredVoice}
                    onChange={(e) => setPreferredVoice(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none font-medium"
                  >
                    <option value="alloy">Alloy (English - Balanced Indian Accent)</option>
                    <option value="kavya">Kavya (ಕನ್ನಡ Native Female)</option>
                    <option value="aarav">Aarav (हिंदी Native Male)</option>
                    <option value="echo">Echo (English - Deeper Cadence)</option>
                    <option value="shimmer">Shimmer (English - Clear Articulation)</option>
                    <option value="custom">My Recorded Voice (from Voice Studio)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    System Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none font-medium"
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (India Standard Time • IST • UTC+05:30)</option>
                  </select>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-50 transition-all flex items-center gap-2"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSaving ? "Saving Changes..." : "Save Language & Region"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 3: NOTIFICATIONS */}
          {activeTab === "notifications" && (
            <div className="glass-card p-6 space-y-5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white pb-2 border-b border-slate-200 dark:border-slate-800">
                Notification Preferences
              </h3>
              <p className="text-xs text-slate-500">
                Configure how and when CallMate AI alerts you regarding scheduled call dispatches and follow-ups.
              </p>

              <div className="space-y-3">
                <label className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">Email Call Summaries</p>
                    <p className="text-[11px] text-slate-500">Receive transcripts and extracted action items via email upon call completion.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifications.email}
                    onChange={(e) => setNotifications({ ...notifications, email: e.target.checked })}
                    className="w-4 h-4 text-brand-600 rounded focus:ring-brand-500"
                  />
                </label>

                <label className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">SMS Dispatch Alerts</p>
                    <p className="text-[11px] text-slate-500">Receive SMS notifications if a scheduled call fails or requires manual review.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifications.sms}
                    onChange={(e) => setNotifications({ ...notifications, sms: e.target.checked })}
                    className="w-4 h-4 text-brand-600 rounded focus:ring-brand-500"
                  />
                </label>

                <label className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">In-App Live Status Toasts</p>
                    <p className="text-[11px] text-slate-500">Show live browser notifications when background worker completes tasks.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifications.in_app}
                    onChange={(e) => setNotifications({ ...notifications, in_app: e.target.checked })}
                    className="w-4 h-4 text-brand-600 rounded focus:ring-brand-500"
                  />
                </label>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleSubmitProfile}
                  disabled={isSaving}
                  className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-50 transition-all flex items-center gap-2"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSaving ? "Saving..." : "Save Notification Preferences"}
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: PRIVACY & SECURITY */}
          {activeTab === "security" && (
            <div className="space-y-6">
              {/* Change Password Card */}
              <div className="glass-card p-6 space-y-4">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <KeyRound className="w-4 h-4 text-brand-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Change Password
                  </h3>
                </div>

                <form onSubmit={handleChangePassword} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Current Password
                    </label>
                    <input
                      type="password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        New Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Confirm New Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isChangingPassword}
                    className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 transition-colors disabled:opacity-50"
                  >
                    {isChangingPassword ? "Updating Password..." : "Update Password"}
                  </button>
                </form>
              </div>

              {/* Data Export Card */}
              <div className="glass-card p-6 space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <Download className="w-4 h-4 text-emerald-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Export Personal Data Archive
                  </h3>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Download a complete, machine-readable JSON copy of your profile, contacts, AI message templates, audio records, and verified call history in compliance with Indian DPDP principles.
                </p>
                <button
                  type="button"
                  onClick={handleExportData}
                  disabled={isExporting}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 transition-colors flex items-center gap-2 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {isExporting ? "Generating Export Archive..." : "Download JSON Archive"}
                </button>
              </div>

              {/* Account Erasure / Delete Card */}
              <div className="glass-card p-6 space-y-3 border border-rose-200 dark:border-rose-900/50 bg-rose-50/20 dark:bg-rose-950/10">
                <div className="flex items-center gap-2 pb-2 border-b border-rose-200 dark:border-rose-900/40">
                  <Trash2 className="w-4 h-4 text-rose-600" />
                  <h3 className="text-sm font-bold text-rose-900 dark:text-rose-300">
                    Delete Account & Purge Data
                  </h3>
                </div>
                <p className="text-xs text-rose-800/80 dark:text-rose-400 leading-relaxed">
                  Permanently erase your user profile, saved contacts, audio files, and historical logs. This action is irreversible.
                </p>

                {!showDeleteConfirm ? (
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(true)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 transition-colors shadow-sm"
                  >
                    Request Account Erasure
                  </button>
                ) : (
                  <form onSubmit={handleDeleteAccount} className="space-y-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800">
                    <p className="text-xs font-bold text-rose-600">
                      Confirm Account Erasure: Please type your current password to proceed.
                    </p>
                    <input
                      type="password"
                      required
                      placeholder="Enter your current password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50/40 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-rose-500 outline-none"
                    />
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={isDeletingAccount}
                        className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                      >
                        {isDeletingAccount ? "Deleting..." : "Permanently Delete My Account"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowDeleteConfirm(false);
                          setDeletePassword("");
                        }}
                        className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: HELP & SUPPORT */}
          {activeTab === "support" && (
            <div className="glass-card p-6 space-y-5">
              <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
                <HelpCircle className="w-5 h-5 text-brand-500" />
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Help & Support</h2>
                  <p className="text-xs text-slate-500">Guidance for scheduling calls, language models, and account safety</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-emerald-500" />
                    Workspace Plan
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">Active Plan (Kannada, English, Hindi supported)</p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                  <p className="font-bold text-slate-900 dark:text-white">Support Desk</p>
                  <p className="text-slate-600 dark:text-slate-400">Contact your platform administrator or reach support@callmate.ai</p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: ABOUT CALLMATE AI */}
          {activeTab === "about" && (
            <div className="glass-card p-6 space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-800">
                <Info className="w-5 h-5 text-brand-500" />
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">About CallMate AI</h2>
                  <p className="text-xs text-slate-500">Version 1.0 • Your Personal AI Call Assistant</p>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                CallMate AI helps you draft multilingual call scripts in Kannada, English, and Hindi, record your own voice or preview AI voices, schedule permitted calls in Asia/Kolkata (IST), and review transcripts with extracted action items.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
