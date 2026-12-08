import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const raw = (
    process.env.BACKEND_URL ||
    process.env.BACKEND_PUBLIC_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    process.env.RENDER_BACKEND_URL ||
    process.env.API_URL ||
    (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/api(\/v1)?\/?$/, "") ||
    (process.env.NODE_ENV !== "production" ? "http://127.0.0.1:8000" : "")
  )
    .trim()
    .replace(/\/+$/, "");
  if (!raw) {
    return NextResponse.json(
      { status: "misconfigured", detail: "Set BACKEND_URL or NEXT_PUBLIC_API_URL" },
      { status: 502 }
    );
  }
  const backendBase = raw.startsWith("http://") || raw.startsWith("https://") ? raw : `https://${raw}`;
  try {
    const res = await fetch(`${backendBase}/health`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch (err: any) {
    return NextResponse.json(
      { status: "unreachable", detail: err?.message || "Backend unreachable" },
      { status: 502 }
    );
  }
}
