"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Mic,
  Volume2,
  Play,
  Pause,
  Trash2,
  Sparkles,
  Music,
  CheckCircle2,
  Clock,
  HardDrive
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import AudioWaveRecorder from "@/components/AudioWaveRecorder";
import EmptyState from "@/components/EmptyState";

export default function VoicesPage() {
  const { user, isLoading: authLoading, refreshProfile } = useAuth();
  const router = useRouter();

  const [voices, setVoices] = useState<any[]>([]);
  const [audioAssets, setAudioAssets] = useState<any[]>([]);
  const [activeVoicePlaying, setActiveVoicePlaying] = useState<string | null>(null);
  const [playingAssetId, setPlayingAssetId] = useState<number | null>(null);
  const audioElRef = React.useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = React.useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<"record" | "ai">("record");
  const [voiceLanguage, setVoiceLanguage] = useState("en");
  const [voiceStyle, setVoiceStyle] = useState("neutral");
  const [speechSpeed, setSpeechSpeed] = useState("1.0");
  const [isLoading, setIsLoading] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const stopRecordedAudio = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (audioObjectUrlRef.current) {
      window.URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    setPlayingAssetId(null);
  };

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      stopRecordedAudio();
    };
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      if (user.preferred_language) {
        setVoiceLanguage(user.preferred_language);
      }
      loadVoiceData();
    }
  }, [user, authLoading, router]);

  const loadVoiceData = async () => {
    if (!user) return;
    try {
      const [vList, aList] = await Promise.all([
        api.listVoices().catch(() => []),
        api.listAudioAssets().catch(() => [])
      ]);
      setVoices(vList);
      setAudioAssets(aList);
    } catch (e: any) {
      if (e?.status === 401) {
        router.push("/login");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const toggleVoiceSample = (voiceId: string) => {
    if (typeof window === "undefined") return;

    if (activeVoicePlaying === voiceId) {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setActiveVoicePlaying(null);
      return;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      
      let text = "Hello, this is CallMate AI. Delivering your spoken calls accurately and on time.";
      let lang = "en-IN";

      if (voiceId === "kannada_female") {
        text = "ನಮಸ್ಕಾರ! ನಾನು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಧ್ವನಿ ಸಹಾಯಕ. ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ಸ್ಪಷ್ಟವಾಗಿ ತಲುಪಿಸುತ್ತೇನೆ.";
        lang = "kn-IN";
      } else if (voiceId === "hindi_male") {
        text = "नमस्ते! मैं कॉलमेट एआई हूँ। आपका संदेश बिल्कुल सही समय पर पहुँचाया जाएगा।";
        lang = "hi-IN";
      } else if (voiceId === "shimmer") {
        text = "Hello! I am CallMate AI's friendly voice. I will deliver your personal reminders warmly.";
        lang = "en-IN";
      } else if (voiceId === "echo") {
        text = "Good day. This is CallMate AI calling with a scheduled notification on your behalf.";
        lang = "en-IN";
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.rate = parseFloat(speechSpeed) || 1.0;

      // Try finding suitable voice if available
      const voicesList = window.speechSynthesis.getVoices();
      const match = voicesList.find((v) => v.lang.startsWith(lang.slice(0, 2)));
      if (match) utterance.voice = match;

      utterance.onend = () => setActiveVoicePlaying(null);
      utterance.onerror = () => setActiveVoicePlaying(null);

      window.speechSynthesis.speak(utterance);
      setActiveVoicePlaying(voiceId);
    } else {
      setActiveVoicePlaying(voiceId);
      setTimeout(() => setActiveVoicePlaying(null), 3000);
    }
  };

  const handleDeleteAsset = async (id: number) => {
    if (!confirm("Are you sure you want to delete this recorded voice asset?")) return;
    setStatusMessage(null);
    try {
      await api.deleteAudio(id);
      setStatusMessage({ type: "success", text: "Recorded voice asset deleted." });
      loadVoiceData();
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to delete audio asset" });
    }
  };

  const handleSaveVoiceSettings = async () => {
    setIsSavingSettings(true);
    setStatusMessage(null);
    try {
      await api.updateProfile({ preferred_language: voiceLanguage });
      await refreshProfile();
      setStatusMessage({ type: "success", text: "Voice preferences saved for upcoming calls." });
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to save voice preferences." });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleToggleRecordedPlayback = async (assetId: number) => {
    if (playingAssetId === assetId) {
      stopRecordedAudio();
      return;
    }
    stopRecordedAudio();
    setStatusMessage(null);
    try {
      const objectUrl = await api.fetchAudioBlobUrl(assetId);
      audioObjectUrlRef.current = objectUrl;
      const audio = new Audio(objectUrl);
      audioElRef.current = audio;
      audio.onended = () => stopRecordedAudio();
      audio.onerror = () => {
        stopRecordedAudio();
        setStatusMessage({ type: "error", text: "Unable to play this audio recording." });
      };
      setPlayingAssetId(assetId);
      await audio.play();
    } catch (err: any) {
      stopRecordedAudio();
      setStatusMessage({ type: "error", text: err?.message || "Failed to load audio recording." });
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
    <div className="space-y-8 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
          <Mic className="w-7 h-7 text-brand-500" />
          Voice Studio & Audio Assets
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
          Record your own voice notes with live waveform analysis or preview native AI speech models.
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
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Tabs matching Reference Design Card 5 */}
      <div className="flex items-center gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80 max-w-xs">
        <button
          onClick={() => setActiveTab("record")}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
            activeTab === "record"
              ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
          }`}
        >
          Record Voice
        </button>
        <button
          onClick={() => setActiveTab("ai")}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
            activeTab === "ai"
              ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-400 shadow-sm"
              : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
          }`}
        >
          AI Voice Models
        </button>
      </div>

      {activeTab === "record" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Interactive Waveform Recorder (7 cols) */}
          <div className="lg:col-span-7">
            <AudioWaveRecorder onRecorded={() => loadVoiceData()} />
          </div>

          {/* Right: Voice Settings & My Voices (5 cols) matching Card 5 */}
          <div className="lg:col-span-5 space-y-4">
            <div className="glass-card p-5 space-y-4 border border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white pb-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-brand-500" />
                Voice Settings
              </h3>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Language Calibration
                  </label>
                  <select
                    value={voiceLanguage}
                    onChange={(e) => setVoiceLanguage(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-slate-900 dark:text-white outline-none"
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
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Voice Style
                  </label>
                  <select
                    value={voiceStyle}
                    onChange={(e) => setVoiceStyle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-slate-900 dark:text-white outline-none"
                  >
                    <option value="neutral">Neutral & Professional</option>
                    <option value="warm">Warm & Empathetic</option>
                    <option value="authoritative">Authoritative / Business</option>
                    <option value="casual">Casual & Friendly</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-slate-700 dark:text-slate-300">
                      Speech Speed
                    </label>
                    <span className="text-[10px] text-brand-600 font-bold">
                      {speechSpeed}x ({Number(speechSpeed) === 1 ? "Normal" : Number(speechSpeed) < 1 ? "Slower" : "Faster"})
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.75"
                    max="1.25"
                    step="0.05"
                    value={speechSpeed}
                    onChange={(e) => setSpeechSpeed(e.target.value)}
                    className="w-full accent-brand-600 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
                    <span>0.75x</span>
                    <span>1.0x (Normal)</span>
                    <span>1.25x</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSaveVoiceSettings}
                disabled={isSavingSettings}
                className="w-full py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all disabled:opacity-50"
              >
                {isSavingSettings ? "Saving..." : "Save Voice Settings"}
              </button>
            </div>

            {/* My Voices Mini List matching Card 5 */}
            <div className="glass-card p-5 space-y-3 border border-slate-200 dark:border-slate-800">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center justify-between">
                <span>My Voices</span>
                <span className="text-brand-600">{audioAssets.length} saved</span>
              </h4>
              {audioAssets.length === 0 ? (
                <p className="text-xs text-slate-500 italic py-2">
                  No personal recordings yet. Record a note using the left microphone tool.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {audioAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <div className="w-6 h-6 rounded-full bg-brand-100 text-brand-600 flex items-center justify-center shrink-0">
                          <Mic className="w-3 h-3" />
                        </div>
                        <span className="font-semibold truncate">{asset.title}</span>
                      </div>
                      <button
                        onClick={() => handleDeleteAsset(asset.id)}
                        className="text-rose-500 hover:text-rose-700 p-1"
                        title="Delete voice"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Supported AI Voice Options */
        <div className="glass-card p-6 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-brand-500" />
                Supported Indian & Regional AI Voices
              </h3>
              <p className="text-xs text-slate-500">
                Natural speech synthesis calibrated for Indian accents, Kannada native diction, and Hindi fluency.
              </p>
            </div>
          </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {voices.map((voice) => (
            <div
              key={voice.id}
              className={`p-4 rounded-xl border transition-all ${
                activeVoicePlaying === voice.id
                  ? "border-brand-500 bg-brand-50/50 dark:bg-brand-950/40 shadow-glow"
                  : "border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 hover:border-slate-300"
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    {voice.name}
                  </h4>
                  <span className="text-[10px] uppercase font-bold text-brand-600 dark:text-brand-400">
                    {voice.language} • {voice.gender}
                  </span>
                </div>
                <button
                  onClick={() => toggleVoiceSample(voice.id)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                    activeVoicePlaying === voice.id
                      ? "bg-brand-600 text-white animate-pulse"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-brand-100"
                  }`}
                  title="Play Sample"
                >
                  {activeVoicePlaying === voice.id ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  )}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {voice.description}
              </p>
              {activeVoicePlaying === voice.id && (
                <div className="mt-2.5 flex items-center gap-1">
                  <span className="w-1.5 h-3 rounded bg-brand-500 animate-wave-pulse" />
                  <span className="w-1.5 h-4 rounded bg-brand-500 animate-wave-pulse" style={{ animationDelay: "150ms" }} />
                  <span className="w-1.5 h-2 rounded bg-brand-500 animate-wave-pulse" style={{ animationDelay: "300ms" }} />
                  <span className="text-[10px] font-semibold text-brand-600 ml-1.5">Sampling Voice...</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      )}

      {/* User Saved Audio Recordings Library */}
      <div className="glass-card p-6 space-y-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Music className="w-4 h-4 text-brand-500" />
          Your Voice Recordings Library ({audioAssets.length})
        </h3>

        {audioAssets.length === 0 ? (
          <EmptyState
            icon={Mic}
            title="No personal recordings saved"
            description="Use the microphone recorder above to record custom voice notes for your calls."
          />
        ) : (
          <div className="space-y-2.5">
            {audioAssets.map((asset) => (
              <div
                key={asset.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 flex items-center justify-between gap-3"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-brand-500" />
                    {asset.title}
                  </p>
                  <p className="text-[11px] text-slate-500 flex items-center gap-2">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {asset.duration_seconds}s
                    </span>
                    <span>•</span>
                    <span className="flex items-center gap-1">
                      <HardDrive className="w-3 h-3" /> {Math.round(asset.file_size_bytes / 1024)} KB
                    </span>
                    <span>•</span>
                    <span>{new Date(asset.created_at).toLocaleDateString()}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleRecordedPlayback(asset.id)}
                    className="px-2.5 py-1 rounded-lg text-xs font-semibold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/60 hover:bg-brand-100 inline-flex items-center gap-1"
                  >
                    {playingAssetId === asset.id ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Play</span>
                      </>
                    )}
                  </button>
                  <button
                    onClick={() => handleDeleteAsset(asset.id)}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    title="Delete Recording"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
