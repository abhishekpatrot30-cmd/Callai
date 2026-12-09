"use client";

import React from "react";
import { Globe, Sparkles, Check, Loader2 } from "lucide-react";
import {
  ASSISTANT_LANGUAGE_OPTIONS,
  type AssistantLanguageOption,
} from "@/lib/languages";

interface LanguageSelectorProps {
  value: AssistantLanguageOption;
  onChange: (next: AssistantLanguageOption) => void | Promise<void>;
  isSaving?: boolean;
  compact?: boolean;
}

export default function LanguageSelector({
  value,
  onChange,
  isSaving = false,
  compact = false,
}: LanguageSelectorProps) {
  return (
    <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              AI Language Settings
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              Auto-detect spoken language or lock preferred voice & chat language
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border border-[#DCE4D5] dark:border-[#262C26]">
          {isSaving ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin text-[#B7F34A]" />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3 h-3 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>8 Languages + Auto</span>
            </>
          )}
        </span>
      </div>

      {compact ? (
        <select
          value={value}
          disabled={isSaving}
          onChange={(e) => onChange(e.target.value as AssistantLanguageOption)}
          aria-label="Select AI language"
          className="w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
        >
          {ASSISTANT_LANGUAGE_OPTIONS.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.label}
            </option>
          ))}
        </select>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {ASSISTANT_LANGUAGE_OPTIONS.map((opt) => {
            const active = value === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                disabled={isSaving}
                onClick={() => onChange(opt.code)}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl border text-left text-xs font-semibold transition-all disabled:opacity-60 ${
                  active
                    ? "bg-[#B7F34A]/20 border-[#9BD62F] text-[#172017] dark:bg-[#B7F34A]/15 dark:border-[#B7F34A] dark:text-[#F5F7F2]"
                    : "bg-[#F6F8F4] dark:bg-[#111411] border-[#DCE4D5] dark:border-[#262C26] text-[#566156] dark:text-[#A0A69D] hover:border-[#B7F34A]/60"
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && (
                  <Check className="w-3.5 h-3.5 text-[#2E4606] dark:text-[#B7F34A] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}

      <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
        Additional regional languages can be added cleanly via CallMate language profiles without changing your saved rules.
      </p>
    </div>
  );
}
