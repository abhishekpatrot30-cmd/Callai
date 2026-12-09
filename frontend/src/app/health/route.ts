import { NextResponse } from "next/server";
import { resolveServerBackendBase } from "@/lib/backend-url";

export const dynamic = "force-dynamic";

export async function GET() {
  const backendBase = resolveServerBackendBase();
  if (!backendBase) {
    return NextResponse.json(
      { status: "misconfigured", detail: "Set BACKEND_URL or NEXT_PUBLIC_API_URL to your Render backend URL." },
      { status: 502 }
    );
  }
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
