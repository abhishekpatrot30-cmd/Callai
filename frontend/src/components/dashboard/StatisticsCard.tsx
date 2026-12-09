"use client";

import React, { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  PhoneIncoming,
  Bot,
  Voicemail,
  PhoneMissed,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

interface TrendPoint {
  date: string;
  calls_scheduled: number;
  calls_completed: number;
  calls_failed: number;
}

interface StatisticsCardProps {
  totalIncoming: number;
  aiAnswered: number;
  messagesCollected: number;
  missedOrEscalated: number;
  trend?: TrendPoint[];
  isLoading?: boolean;
}

function AnimatedNumber({ value }: { value: number }) {
  const reduceMotion = useReducedMotion();
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (reduceMotion) {
      setDisplay(value);
      return;
    }
    const startVal = 0;
    const duration = 500;
    const startTime = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(startVal + (value - startVal) * eased));
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, reduceMotion]);

  return <span>{display.toLocaleString("en-IN")}</span>;
}

export default function StatisticsCard({
  totalIncoming,
  aiAnswered,
  messagesCollected,
  missedOrEscalated,
  trend = [],
  isLoading = false,
}: StatisticsCardProps) {
  const reduceMotion = useReducedMotion();
  const [isChartMounted, setIsChartMounted] = useState(false);

  useEffect(() => {
    setIsChartMounted(true);
  }, []);
  const cards = [
    {
      label: "Total Incoming Calls",
      value: totalIncoming,
      hint: "Logged inbound calls",
      icon: PhoneIncoming,
      accent: "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A]",
    },
    {
      label: "AI Answered Calls",
      value: aiAnswered,
      hint: "Handled automatically by AI",
      icon: Bot,
      accent: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    },
    {
      label: "Messages Collected",
      value: messagesCollected,
      hint: "Voicemails & caller notes",
      icon: Voicemail,
      accent: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    },
    {
      label: "Missed or Escalated",
      value: missedOrEscalated,
      hint: "Unanswered or handed off",
      icon: PhoneMissed,
      accent: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    },
  ];

  const hasTrendData = trend.some(
    (t) => t.calls_completed > 0 || t.calls_failed > 0 || t.calls_scheduled > 0
  );

  return (
    <section aria-label="Call Statistics" className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
        {cards.map((c, idx) => {
          const Icon = c.icon;
          return (
            <motion.div
              key={c.label}
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: reduceMotion ? 0 : 0.06 + idx * 0.05 }}
              whileHover={reduceMotion ? undefined : { y: -3, scale: 1.01 }}
              className="group relative overflow-hidden rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/80 hover:shadow-md p-4 sm:p-5 transition-all"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-6 -top-6 w-20 h-20 rounded-full bg-[#B7F34A]/10 opacity-0 group-hover:opacity-100 blur-xl transition-opacity duration-300"
              />
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <p className="text-xs font-semibold text-[#566156] dark:text-[#A0A69D] truncate">
                    {c.label}
                  </p>
                  {isLoading ? (
                    <div className="h-7 w-16 rounded-lg bg-[#EEF2EA] dark:bg-[#111411] animate-pulse" />
                  ) : (
                    <p className="text-2xl sm:text-3xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tabular-nums">
                      <AnimatedNumber value={c.value} />
                    </p>
                  )}
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] truncate">
                    {c.hint}
                  </p>
                </div>

                <div
                  className={`w-9 h-9 rounded-xl ${c.accent} flex items-center justify-center shrink-0 transition-transform group-hover:scale-105`}
                >
                  <Icon className="w-4 h-4" />
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Live 7-Day Activity Chart (rendered strictly from real backend metrics) */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: 0.2 }}
        className="rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              7-Day Call Activity
            </h3>
            <p className="text-[11px] text-[#A0A69D]">
              Completed vs scheduled and failed calls from your database
            </p>
          </div>
          {!hasTrendData && (
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D]">
              No calls recorded in past 7 days
            </span>
          )}
        </div>

        <div className="h-44 w-full min-w-0">
          {isChartMounted ? (
            <ResponsiveContainer width="100%" height={176} minWidth={0}>
              <AreaChart data={trend} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
              <defs>
                <linearGradient id="callmateLimeGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#B7F34A" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="#B7F34A" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(160,166,157,0.18)" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: "#A0A69D" }}
                tickFormatter={(d: string) => d.slice(5)}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 10, fill: "#A0A69D" }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#111411",
                  borderColor: "#262C26",
                  borderRadius: "12px",
                  fontSize: "11px",
                  color: "#F5F7F2",
                }}
              />
              <Area
                type="monotone"
                dataKey="calls_completed"
                name="Completed"
                stroke="#84cc16"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#callmateLimeGrad)"
              />
              <Area
                type="monotone"
                dataKey="calls_scheduled"
                name="Scheduled"
                stroke="#38bdf8"
                strokeWidth={1.6}
                fillOpacity={0.06}
                fill="#38bdf8"
              />
            </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full w-full rounded-xl bg-[#EEF2EA]/70 dark:bg-[#111411] animate-pulse" />
          )}
        </div>
      </motion.div>
    </section>
  );
}
