import { NextRequest, NextResponse } from "next/server";
import { getBackendUrlMissingPayload, getServerBackendBase } from "@/lib/api-config";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALLOWED_REQUEST_HEADERS = new Set([
  "authorization",
  "content-type",
  "accept",
  "accept-language",
  "cookie",
  "user-agent",
  "x-requested-with",
  "x-callmate-signature",
  "x-twilio-signature",
]);

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const backendBase = getServerBackendBase();
  if (!backendBase) {
    return NextResponse.json(getBackendUrlMissingPayload(), { status: 502 });
  }

  const { path } = await context.params;
  const subPath = (path || []).join("/");
  const targetUrl = `${backendBase}/api/v1/${subPath}${req.nextUrl.search}`;

  const forwardHeaders = new Headers();
  req.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (ALLOWED_REQUEST_HEADERS.has(lower)) {
      forwardHeaders.set(key, value);
    }
  });

  const hasBody = !["GET", "HEAD"].includes(req.method.toUpperCase());
  const bodyBuffer = hasBody ? await req.arrayBuffer() : undefined;

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
      cache: "no-store",
      redirect: "follow",
    });

    const resHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (
        lower !== "transfer-encoding" &&
        lower !== "content-encoding" &&
        lower !== "content-length" &&
        lower !== "connection"
      ) {
        resHeaders.append(key, value);
      }
    });

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch (err: any) {
    const reason = err?.cause?.code || err?.cause?.message || err?.message || "network error";
    return NextResponse.json(
      { detail: `Could not reach backend API (${reason}).` },
      { status: 502 }
    );
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, ctx);
}
export async function POST(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, ctx);
}
export async function PUT(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, ctx);
}
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, ctx);
}
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, ctx);
}
export async function OPTIONS(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, ctx);
}
