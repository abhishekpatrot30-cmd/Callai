/**
 * Centralized API Configuration for CallMate AI Frontend (Next.js 15).
 *
 * Rules:
 * - Browser code uses NEXT_PUBLIC_API_URL (defaulting to same-origin `/api/v1` proxy).
 * - Server-side Next.js route handlers (/api/v1/*, /health) use BACKEND_URL at runtime.
 * - Hardcoded localhost URLs are strictly restricted to local non-production development.
 * - Never exposes private server secrets to browser bundles.
 */

const LOCAL_DEV_BACKEND_URL = "http://127.0.0.1:8000";

function cleanEnvValue(raw?: string): string {
  return (raw || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function isLocalhostUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes("://localhost") ||
    lower.includes("://127.0.0.1") ||
    lower.includes("://[::1]") ||
    lower.startsWith("localhost") ||
    lower.startsWith("127.0.0.1")
  );
}

export function normalizeApiBaseUrl(rawValue: string): string {
  const clean = cleanEnvValue(rawValue).replace(/\/+$/, "");
  if (!clean) return "";
  if (process.env.NODE_ENV === "production" && isLocalhostUrl(clean)) {
    return "";
  }
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    if (clean.endsWith("/api/v1")) return clean;
    if (clean.endsWith("/api")) return `${clean}/v1`;
    return `${clean}/api/v1`;
  }
  return clean;
}

/**
 * Browser / shared client API base.
 * Never reads private server-only variables in the browser.
 */
export function getClientApiBase(): string {
  const publicUrl = normalizeApiBaseUrl(process.env.NEXT_PUBLIC_API_URL || "");
  if (publicUrl) return publicUrl;

  const publicBackend = normalizeApiBaseUrl(process.env.NEXT_PUBLIC_BACKEND_URL || "");
  if (publicBackend) return publicBackend;

  if (typeof window !== "undefined") {
    return "/api/v1";
  }

  const serverOrigin = getServerBackendBase();
  return serverOrigin ? normalizeApiBaseUrl(serverOrigin) : "/api/v1";
}

/**
 * Server-side upstream FastAPI origin for Next.js API Proxy & Health Route Handlers.
 * Evaluated dynamically at request runtime so Render env var updates apply without rebuilds.
 */
export function getServerBackendBase(): string | null {
  const candidates = [
    process.env.BACKEND_URL,
    process.env.BACKEND_PUBLIC_URL,
    process.env.RENDER_BACKEND_URL,
    process.env.API_URL,
    process.env.NEXT_PUBLIC_BACKEND_URL,
    process.env.NEXT_PUBLIC_API_URL,
    process.env.NEXT_PUBLIC_API_BASE_URL,
  ];

  let raw = "";
  for (const item of candidates) {
    const cleaned = cleanEnvValue(item);
    if (!cleaned || cleaned.startsWith("/")) continue;
    if (process.env.NODE_ENV === "production" && isLocalhostUrl(cleaned)) continue;
    raw = cleaned;
    break;
  }

  if (!raw && process.env.NODE_ENV !== "production") {
    raw = LOCAL_DEV_BACKEND_URL;
  }

  if (!raw) return null;

  raw = raw.replace(/\/+$/, "").replace(/\/api(\/v1)?\/?$/i, "").replace(/\/+$/, "");
  if (!raw) return null;

  const resolved =
    raw.startsWith("http://") || raw.startsWith("https://")
      ? raw
      : (() => {
          const hostOnly = raw.split(":")[0] || "";
          const isInternalHost =
            !hostOnly.includes(".") || hostOnly === "localhost" || raw.endsWith(".internal");
          return `${isInternalHost ? "http" : "https"}://${raw}`;
        })();

  try {
    const parsed = new URL(resolved);
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Non-secret diagnostic summary showing which env variable names are present
 * on the Next.js frontend server container (never includes actual values/secrets).
 */
export function getBackendUrlMissingPayload() {
  const pubUrl = cleanEnvValue(process.env.NEXT_PUBLIC_API_URL);
  const rawBackend = cleanEnvValue(
    process.env.BACKEND_URL ||
      process.env.BACKEND_PUBLIC_URL ||
      process.env.RENDER_BACKEND_URL ||
      process.env.API_URL ||
      process.env.NEXT_PUBLIC_BACKEND_URL ||
      ""
  );
  const pubIsRelative = pubUrl.startsWith("/");
  const candidateForReason = rawBackend || (pubIsRelative ? "" : pubUrl);

  let reason = "no BACKEND_URL environment variable found on the Frontend service";
  if (candidateForReason) {
    if (process.env.NODE_ENV === "production" && isLocalhostUrl(candidateForReason)) {
      reason = "localhost/127.0.0.1 URLs are ignored in production";
    } else {
      reason = "configured URL could not be parsed (use plain https://your-backend.onrender.com with no brackets or spaces)";
    }
  }

  return {
    status: "misconfigured",
    detail: `Backend API URL is not configured on the frontend server (${reason}). On your Frontend host (Vercel/Render) -> Environment Variables, set BACKEND_URL to your Render Backend URL (https://...) and redeploy.`,
    env_check: {
      has_BACKEND_URL: Boolean(cleanEnvValue(process.env.BACKEND_URL)),
      has_BACKEND_PUBLIC_URL: Boolean(cleanEnvValue(process.env.BACKEND_PUBLIC_URL)),
      has_RENDER_BACKEND_URL: Boolean(cleanEnvValue(process.env.RENDER_BACKEND_URL)),
      has_NEXT_PUBLIC_BACKEND_URL: Boolean(cleanEnvValue(process.env.NEXT_PUBLIC_BACKEND_URL)),
      NEXT_PUBLIC_API_URL_mode: pubIsRelative ? "relative_proxy" : pubUrl ? "configured" : "unset",
      node_env: process.env.NODE_ENV || "unknown",
    },
  };
}
