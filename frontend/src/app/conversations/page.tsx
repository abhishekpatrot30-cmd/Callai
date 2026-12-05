"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageSquare, Trash2, ArrowRight, AlertCircle, Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardSidebar from "@/components/DashboardSidebar";
import type { ConversationDetail, ConversationSummary } from "@/types/assistant";

export default function ConversationsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<ConversationDetail | null>(null);
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      api
        .listConversations()
        .then(setConversations)
        .catch((err: any) => setError(err.message || "Failed to load conversations."))
        .finally(() => setIsLoading(false));
    }
  }, [user, authLoading, router]);

  const openThread = async (id: string) => {
    setError(null);
    try {
      const detail = await api.getConversation(id);
      setSelectedDetail(detail);
    } catch (err: any) {
      setError(err.message || "Could not load conversation details.");
    }
  };

  const deleteThread = async (id: string) => {
    try {
      await api.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (selectedDetail?.id === id) setSelectedDetail(null);
    } catch (err: any) {
      setError(err.message || "Could not delete conversation.");
    }
  };

  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const filtered = conversations.filter((c) =>
    !search.trim() ? true : c.title.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex flex-col lg:flex-row gap-6">
        <DashboardSidebar />
        <main className="flex-1 min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                AI Conversation History
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Review or manage past sessions with your Personal AI Assistant.
              </p>
            </div>
            <Link
              href="/assistant"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 shadow-glow"
            >
              <span>Open AI Assistant</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {error && (
            <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 glass-card p-4 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter sessions..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
              </div>

              {isLoading ? (
                <p className="text-xs text-slate-500 text-center py-6">Loading conversations...</p>
              ) : filtered.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">No conversations found.</p>
              ) : (
                <div className="space-y-2 max-h-[480px] overflow-y-auto">
                  {filtered.map((conv) => (
                    <div
                      key={conv.id}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                        selectedDetail?.id === conv.id
                          ? "bg-brand-50/70 dark:bg-brand-950/40 border-brand-300 dark:border-brand-700"
                          : "bg-white/60 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openThread(conv.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {conv.title}
                        </p>
                        <p className="text-[10px] text-slate-500 uppercase mt-0.5">
                          {conv.language} · {new Date(conv.updated_at).toLocaleString()}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteThread(conv.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 glass-card p-5 rounded-3xl border border-slate-200 dark:border-slate-800 min-h-[380px]">
              {!selectedDetail ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-500 py-12">
                  <MessageSquare className="w-8 h-8 text-slate-300 mb-2" />
                  <p>Select a conversation session on the left to view full messages.</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[500px] overflow-y-auto">
                  <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {selectedDetail.title}
                    </h2>
                    <p className="text-[11px] text-slate-500 uppercase">
                      {selectedDetail.language} · {selectedDetail.channel}
                    </p>
                  </div>
                  {selectedDetail.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-3 rounded-2xl text-xs ${
                        m.role === "user"
                          ? "bg-brand-600 text-white ml-8"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 mr-8"
                      }`}
                    >
                      <p className="whitespace-pre-wrap">{m.content}</p>
                      {m.action_status !== "NONE" && (
                        <span className="inline-block mt-1.5 text-[10px] font-bold uppercase opacity-80">
                          Status: {m.action_status}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
