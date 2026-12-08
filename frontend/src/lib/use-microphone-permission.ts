"use client";

import { useCallback, useEffect, useState } from "react";

export type MicPermissionState = "prompt" | "granted" | "denied" | "unsupported";

export function isLoopbackOrHttps(): boolean {
  if (typeof window === "undefined") return true;
  if (window.isSecureContext) return true;
  const host = (window.location.hostname || "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function getLocalhostSwitchUrl(): string | null {
  if (typeof window === "undefined") return null;
  const host = (window.location.hostname || "").toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return null;
  }
  if (window.location.protocol === "https:") {
    return null;
  }
  const portPart = window.location.port ? `:${window.location.port}` : "";
  return `http://localhost${portPart}${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function hasSpeechRecognitionApi(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

export async function acquireMicrophoneStream(): Promise<MediaStream> {
  if (typeof navigator === "undefined") {
    throw new Error("UNAVAILABLE");
  }
  if (navigator.mediaDevices?.getUserMedia) {
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
  const legacyGetUserMedia =
    (navigator as any).getUserMedia ||
    (navigator as any).webkitGetUserMedia ||
    (navigator as any).mozGetUserMedia;
  if (typeof legacyGetUserMedia === "function") {
    return new Promise<MediaStream>((resolve, reject) => {
      legacyGetUserMedia.call(navigator, { audio: true }, resolve, reject);
    });
  }
  const err: any = new Error("Microphone API unavailable in this browser window.");
  err.name = "InsecureContextError";
  throw err;
}

export function useMicrophonePermission() {
  const [micPermission, setMicPermission] = useState<MicPermissionState>("prompt");
  const [micError, setMicError] = useState<string | null>(null);
  const [isCheckingMic, setIsCheckingMic] = useState(false);
  const [localhostUrl, setLocalhostUrl] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const host = (window.location.hostname || "").toLowerCase();
    const isDesktop = !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
    const switchTarget = getLocalhostSwitchUrl();

    if (host === "0.0.0.0" || (switchTarget && isDesktop)) {
      window.location.replace(
        switchTarget ||
          `http://localhost${window.location.port ? `:${window.location.port}` : ""}${window.location.pathname}${window.location.search}${window.location.hash}`
      );
      return;
    }
    setLocalhostUrl(switchTarget);
  }, []);

  const refreshPermission = useCallback(async () => {
    if (typeof navigator === "undefined") {
      setMicPermission("unsupported");
      return "unsupported" as const;
    }

    const hasMedia =
      Boolean(navigator.mediaDevices?.getUserMedia) ||
      Boolean(
        (navigator as any).getUserMedia ||
          (navigator as any).webkitGetUserMedia ||
          (navigator as any).mozGetUserMedia
      );

    if (!hasMedia && !hasSpeechRecognitionApi()) {
      setMicPermission("prompt");
      return "prompt" as const;
    }

    try {
      if (navigator.permissions?.query) {
        const status = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        const nextState: MicPermissionState =
          status.state === "granted" || status.state === "denied" ? status.state : "prompt";
        setMicPermission(nextState);
        status.onchange = () => {
          setMicPermission(
            status.state === "granted" || status.state === "denied" ? status.state : "prompt"
          );
        };
        return nextState;
      }
    } catch {
      // Safari / WebViews may omit microphone in permissions.query
    }

    setMicPermission("prompt");
    return "prompt" as const;
  }, []);

  useEffect(() => {
    refreshPermission();
  }, [refreshPermission]);

  const requestMicrophoneAccess = useCallback(async (): Promise<boolean> => {
    setMicError(null);
    setIsCheckingMic(true);
    try {
      const stream = await acquireMicrophoneStream();
      stream.getTracks().forEach((track) => track.stop());
      setMicPermission("granted");
      return true;
    } catch (err: any) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setMicPermission("denied");
        setMicError(
          "Allow microphone permission in your browser address bar to talk directly, or tap Upload Audio."
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setMicError("No microphone device detected. You can type or tap Upload Audio.");
      } else if (name === "InsecureContextError") {
        const switchUrl = getLocalhostSwitchUrl();
        if (switchUrl && typeof window !== "undefined") {
          window.location.replace(switchTargetUrl(switchUrl));
          return false;
        }
        if (hasSpeechRecognitionApi()) {
          setMicPermission("granted");
          return true;
        }
        setLocalhostUrl(switchUrl);
        setMicPermission("prompt");
        setMicError("Live microphone is unavailable in this window. Use Upload Audio or type below.");
      } else {
        setMicError("Unable to access microphone. Check your browser and OS audio permissions.");
      }
      return false;
    } finally {
      setIsCheckingMic(false);
    }
  }, []);

  return {
    micPermission,
    micError,
    isCheckingMic,
    localhostUrl,
    requestMicrophoneAccess,
    refreshPermission,
    clearMicError: () => setMicError(null),
  };
}

function switchTargetUrl(url: string): string {
  return url;
}
