"use client";

import React from "react";
import { RotateCcw, Info } from "lucide-react";

interface AutomationRetrySettingsProps {
  maxRetries: number;
  onChangeMaxRetries: (val: number) => void;
  retryDelaySeconds: number;
  onChangeRetryDelaySeconds: (val: number) => void;
  retryBackoffMultiplier: number;
  onChangeRetryBackoffMultiplier: (val: number) => void;
}

export default function AutomationRetrySettings({
  maxRetries,
  onChangeMaxRetries,
  retryDelaySeconds,
  onChangeRetryDelaySeconds,
  retryBackoffMultiplier,
  onChangeRetryBackoffMultiplier,
}: AutomationRetrySettingsProps) {
  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <RotateCcw className="w-3.5 h-3.5 text-indigo-500" />
          <span>Retry Policy & Safeguards</span>
        </h3>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Max Retries (0–10)
          </label>
          <input
            type="number"
            min={0}
            max={10}
            value={maxRetries}
            onChange={(e) => onChangeMaxRetries(Math.min(10, Math.max(0, Number(e.target.value) || 0)))}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Initial Retry Delay (sec)
          </label>
          <input
            type="number"
            min={10}
            max={86400}
            value={retryDelaySeconds}
            onChange={(e) => onChangeRetryDelaySeconds(Math.min(86400, Math.max(10, Number(e.target.value) || 60)))}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
            Backoff Multiplier (1.0–10.0)
          </label>
          <input
            type="number"
            min={1}
            max={10}
            step={0.5}
            value={retryBackoffMultiplier}
            onChange={(e) =>
              onChangeRetryBackoffMultiplier(Math.min(10, Math.max(1, Number(e.target.value) || 1)))
            }
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-start gap-1.5 leading-relaxed">
        <Info className="w-3.5 h-3.5 text-brand-500 shrink-0 mt-0.5" />
        <span>
          Only temporary carrier/network failures retry automatically. Revoked consent, invalid numbers,
          and permanent carrier rejections are never retried. Calls outside the 08:00–21:00 local window
          automatically defer to the next valid window.
        </span>
      </p>
    </div>
  );
}
