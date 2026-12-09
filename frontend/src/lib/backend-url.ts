/**
 * Resolves the upstream FastAPI backend origin for Next.js SSR / API proxy handlers.
 * Handles:
 * - Full URLs (`https://my-api.onrender.com` or accidental `/api/v1` suffix)
 * - Render internal `fromService` hostport values (e.g. `callmate-backend:10000` -> `http://...`)
 * - Bare public domains (e.g. `my-api.onrender.com` -> `https://...`)
 */
export function resolveServerBackendBase(): string | null {
  const candidates = [
    process.env.BACKEND_URL,
    process.env.BACKEND_PUBLIC_URL,
    process.env.NEXT_PUBLIC_BACKEND_URL,
    process.env.RENDER_BACKEND_URL,
    process.env.API_URL,
    process.env.NEXT_PUBLIC_API_URL,
  ];

  let raw = "";
  for (const item of candidates) {
    const cleaned = (item || "").trim();
    if (!cleaned || cleaned.startsWith("/")) continue;
    raw = cleaned;
    break;
  }

  if (!raw && process.env.NODE_ENV !== "production") {
    raw = "http://127.0.0.1:8000";
  }

  if (!raw) return null;

  raw = raw.replace(/\/+$/, "").replace(/\/api(\/v1)?\/?$/i, "").replace(/\/+$/, "");
  if (!raw) return null;

  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    return raw;
  }

  const hostOnly = raw.split(":")[0] || "";
  const isInternalHost = !hostOnly.includes(".") || hostOnly === "localhost" || raw.endsWith(".internal");
  return `${isInternalHost ? "http" : "https"}://${raw}`;
}
