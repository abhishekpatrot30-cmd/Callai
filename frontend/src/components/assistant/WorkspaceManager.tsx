"use client";

import React, { useEffect, useState } from "react";
import { Building2, Plus, Users, Tag, CheckCircle2, AlertCircle } from "lucide-react";
import { api } from "@/lib/api";
import type { CustomerCategory, Workspace, WorkspaceAnalytics } from "@/types/assistant";

export default function WorkspaceManager() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [categories, setCategories] = useState<CustomerCategory[]>([]);
  const [analytics, setAnalytics] = useState<WorkspaceAnalytics | null>(null);

  const [newName, setNewName] = useState("");
  const [newMode, setNewMode] = useState<"personal" | "business">("business");
  const [catName, setCatName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadWorkspaces = async () => {
    try {
      const list = await api.listWorkspaces();
      setWorkspaces(list);
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id);
      }
    } catch {
      // Handled gracefully
    }
  };

  useEffect(() => {
    loadWorkspaces();
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    Promise.all([
      api.listWorkspaceCategories(selectedId).catch(() => []),
      api.getWorkspaceAnalytics(selectedId).catch(() => null),
    ]).then(([cats, stats]) => {
      setCategories(cats);
      setAnalytics(stats);
    });
  }, [selectedId]);

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setStatusMsg(null);
    try {
      const created = await api.createWorkspace({
        name: newName.trim(),
        mode: newMode,
        default_language: "en",
        timezone: "Asia/Kolkata",
      });
      setWorkspaces((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setNewName("");
      setStatusMsg({ type: "success", text: `Workspace '${created.name}' created.` });
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Could not create workspace." });
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !catName.trim()) return;
    setStatusMsg(null);
    try {
      const cat = await api.createWorkspaceCategory(selectedId, { name: catName.trim() });
      setCategories((prev) => [cat, ...prev]);
      setCatName("");
      setStatusMsg({ type: "success", text: `Category '${cat.name}' added.` });
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Could not add category." });
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !memberEmail.trim()) return;
    setStatusMsg(null);
    try {
      await api.addWorkspaceMember(selectedId, { email: memberEmail.trim(), role: "MEMBER" });
      setMemberEmail("");
      const stats = await api.getWorkspaceAnalytics(selectedId);
      setAnalytics(stats);
      setStatusMsg({ type: "success", text: "Team member added to workspace." });
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Could not invite user." });
    }
  };

  return (
    <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
        <div className="w-10 h-10 rounded-2xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-300 flex items-center justify-center">
          <Building2 className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Personal & Business Workspaces
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Organize team members, customer categories, and business analytics while preserving personal isolation.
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

      <form onSubmit={handleCreateWorkspace} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Workspace name (e.g. Clinic Front Desk)"
          className="sm:col-span-2 px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
        />
        <select
          value={newMode}
          onChange={(e) => setNewMode(e.target.value as "personal" | "business")}
          className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
        >
          <option value="business">Business Mode</option>
          <option value="personal">Personal Mode</option>
        </select>
        <button
          type="submit"
          disabled={!newName.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Workspace</span>
        </button>
      </form>

      {workspaces.length > 0 && (
        <div className="space-y-4 pt-2">
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="w-full sm:w-auto px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name} ({ws.mode})
              </option>
            ))}
          </select>

          {analytics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <p className="text-slate-400">Members</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white">{analytics.member_count}</p>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <p className="text-slate-400">Categories</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white">{analytics.category_count}</p>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <p className="text-slate-400">Automations</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white">{analytics.total_automations}</p>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800">
                <p className="text-slate-400">Completed Calls</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white">{analytics.completed_calls}</p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <form onSubmit={handleInviteMember} className="flex gap-2">
              <input
                type="email"
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="Invite teammate by email..."
                className="flex-1 px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white"
              >
                <Users className="w-3.5 h-3.5" /> Add
              </button>
            </form>

            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input
                type="text"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Customer category (e.g. VIP, Patients)..."
                className="flex-1 px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-brand-600 text-white"
              >
                <Tag className="w-3.5 h-3.5" /> Add
              </button>
            </form>
          </div>

          {categories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <span
                  key={c.id}
                  className="px-3 py-1 rounded-full text-xs font-semibold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800"
                >
                  {c.name}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
