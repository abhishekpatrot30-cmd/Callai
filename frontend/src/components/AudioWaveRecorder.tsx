"use client";

import React, { useState, useRef, useEffect } from "react";
import { Mic, Square, Play, Pause, RotateCcw, UploadCloud, CheckCircle2, AlertCircle } from "lucide-react";
import { api } from "@/lib/api";
import { acquireMicrophoneStream, getLocalhostSwitchUrl } from "@/lib/use-microphone-permission";

interface AudioWaveRecorderProps {
  onRecorded?: (asset: any) => void;
}

export default function AudioWaveRecorder({ onRecorded }: AudioWaveRecorderProps) {
  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [recordingTitle, setRecordingTitle] = useState("My Voice Note");
  const [isUploading, setIsUploading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [audioLevels, setAudioLevels] = useState<number[]>([15, 20, 30, 25, 40, 15, 20]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const startRecording = async () => {
    setStatusMessage(null);
    setRecordedBlob(null);
    setAudioUrl(null);
    setDurationSeconds(0);
    chunksRef.current = [];

    try {
      const stream = await acquireMicrophoneStream();
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;

      // Audio analysis for real-time waveform visualization
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 32;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const updateWaveform = () => {
        if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== "recording") return;
        analyser.getByteFrequencyData(dataArray);
        const levels = Array.from(dataArray.slice(0, 12)).map(val => Math.max(10, Math.min(60, (val / 255) * 60)));
        setAudioLevels(levels);
        animationFrameRef.current = requestAnimationFrame(updateWaveform);
      };

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
        stream.getTracks().forEach(track => track.stop());
        audioCtx.close();
      };

      mediaRecorder.start(250);
      setIsRecording(true);
      updateWaveform();

      timerRef.current = setInterval(() => {
        setDurationSeconds(prev => prev + 1);
      }, 1000);
    } catch (err: any) {
      const switchUrl = getLocalhostSwitchUrl();
      setStatusMessage({
        type: "error",
        text:
          err?.name === "InsecureContextError" && switchUrl
            ? `Microphone requires localhost or HTTPS. Open ${switchUrl} to record.`
            : "Could not access microphone. Please check browser permissions."
      });
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      if (timerRef.current) clearInterval(timerRef.current);
    }
  };

  const togglePlayback = () => {
    if (!audioPlayerRef.current || !audioUrl) return;
    if (isPlaying) {
      audioPlayerRef.current.pause();
      setIsPlaying(false);
    } else {
      audioPlayerRef.current.play();
      setIsPlaying(true);
    }
  };

  const resetRecording = () => {
    setRecordedBlob(null);
    setAudioUrl(null);
    setDurationSeconds(0);
    setIsPlaying(false);
    setStatusMessage(null);
  };

  const uploadRecording = async () => {
    if (!recordedBlob) return;
    setIsUploading(true);
    setStatusMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", recordedBlob, "user_recording.webm");
      formData.append("title", recordingTitle);
      formData.append("is_user_recording", "true");

      const asset = await api.uploadAudio(formData);
      setStatusMessage({
        type: "success",
        text: `Voice clip "${asset.title}" saved successfully!`
      });
      if (onRecorded) onRecorded(asset);
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err.message || "Failed to upload recording."
      });
    } finally {
      setIsUploading(false);
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  return (
    <div className="glass-card p-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Mic className="w-5 h-5 text-brand-500" />
            Voice Recording Studio
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Record voice instructions or personalized announcements directly from your browser.
          </p>
        </div>
        <div className="text-right">
          <span className="font-mono text-sm font-bold text-slate-700 dark:text-slate-300 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {formatTime(durationSeconds)}
          </span>
        </div>
      </div>

      {/* Waveform Visualization Box */}
      <div className="h-28 rounded-xl bg-slate-950 flex items-center justify-center gap-1.5 px-6 relative overflow-hidden border border-slate-800 shadow-inner">
        {isRecording ? (
          audioLevels.map((lvl, idx) => (
            <div
              key={idx}
              className="w-2 rounded-full bg-gradient-to-t from-brand-600 via-indigo-400 to-blue-400 transition-all duration-100"
              style={{ height: `${lvl}px` }}
            />
          ))
        ) : recordedBlob ? (
          <div className="text-center text-slate-300 text-xs">
            <p className="font-semibold text-emerald-400 flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Recording Ready ({durationSeconds}s)
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Preview playback or save to your voice library below.</p>
          </div>
        ) : (
          <div className="text-center text-slate-500 text-xs">
            <p className="font-medium">Click &quot;Start Recording&quot; to begin audio capture</p>
            <p className="text-[10px] text-slate-600 mt-0.5">Kannada, Hindi, and English voice messages supported</p>
          </div>
        )}

        {isRecording && (
          <div className="absolute top-2.5 right-3 flex items-center gap-1.5 text-[10px] text-rose-400 font-bold uppercase tracking-wider">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
            Live Mic
          </div>
        )}
      </div>

      {/* Hidden audio element for preview */}
      {audioUrl && (
        <audio
          ref={audioPlayerRef}
          src={audioUrl}
          onEnded={() => setIsPlaying(false)}
          className="hidden"
        />
      )}

      {/* Controls */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {!isRecording ? (
            <button
              onClick={startRecording}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-rose-600 to-brand-600 hover:from-rose-500 hover:to-brand-500 shadow-glow transition-all"
            >
              <Mic className="w-4 h-4" />
              {recordedBlob ? "Record Again" : "Start Recording"}
            </button>
          ) : (
            <button
              onClick={stopRecording}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 shadow-lg animate-pulse transition-all"
            >
              <Square className="w-4 h-4 fill-white" />
              Stop Recording
            </button>
          )}

          {recordedBlob && (
            <>
              <button
                onClick={togglePlayback}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {isPlaying ? "Pause" : "Play Preview"}
              </button>
              <button
                onClick={resetRecording}
                className="p-2 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Discard"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {recordedBlob && (
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <input
              type="text"
              value={recordingTitle}
              onChange={(e) => setRecordingTitle(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
              placeholder="Recording Title"
            />
            <button
              onClick={uploadRecording}
              disabled={isUploading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow disabled:opacity-50"
            >
              <UploadCloud className="w-4 h-4" />
              {isUploading ? "Saving..." : "Save Recording"}
            </button>
          </div>
        )}
      </div>

      {statusMessage && (
        <div
          className={`mt-4 p-3 rounded-xl text-xs flex items-center gap-2 ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          {statusMessage.type === "success" ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
          {statusMessage.text}
        </div>
      )}
    </div>
  );
}
