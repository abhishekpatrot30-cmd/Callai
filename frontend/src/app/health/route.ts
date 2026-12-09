import { NextResponse } from "next/server";
import { getBackendUrlMissingPayload, getServerBackendBase } from "@/lib/api-config";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const backendBase = getServerBackendBase();
  if (!backendBase) {
    return NextResponse.json(getBackendUrlMissingPayload(), { status: 502 });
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
