import net from "node:net";
import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(frontendDir, "..");

const requestedPort = Number(process.env.PORT || "3000");
const useHttps =
  process.argv.includes("--https") ||
  String(process.env.USE_HTTPS || "").toLowerCase() === "true";

function checkPortInUse(port) {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once("error", (err) => {
        resolve(err.code === "EADDRINUSE");
      })
      .once("listening", () => {
        tester.close(() => resolve(false));
      })
      .listen(port, "::");
  });
}

function probeExistingServer(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port, path: "/", timeout: 2000 },
      (res) => {
        res.resume();
        resolve(res.statusCode !== undefined && res.statusCode < 500);
      }
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function findNextFreePort(startPort) {
  return new Promise(async (resolve) => {
    let candidate = startPort + 1;
    while (candidate < startPort + 20) {
      const busy = await checkPortInUse(candidate);
      if (!busy) return resolve(candidate);
      candidate += 1;
    }
    resolve(startPort + 1);
  });
}

async function main() {
  const inUse = await checkPortInUse(requestedPort);
  let targetPort = requestedPort;

  if (inUse) {
    const healthy = await probeExistingServer(requestedPort);
    if (healthy && !process.env.FORCE_SECOND_NEXT) {
      console.log(
        `[CallMate Frontend] Server is already running on http://localhost:${requestedPort}. Reuse it in your browser, or stop the existing process before starting another instance.`
      );
      process.exit(0);
    }
    targetPort = await findNextFreePort(requestedPort);
    console.warn(
      `[CallMate Frontend] Port ${requestedPort} is occupied; starting Next.js dev server on fallback port ${targetPort} instead.`
    );
  }

  const nextCacheDir = path.join(frontendDir, ".next");
  if (!inUse && fs.existsSync(nextCacheDir)) {
    try {
      fs.rmSync(nextCacheDir, { recursive: true, force: true });
      console.log("[CallMate Frontend] Cleared stale .next cache for clean dev startup.");
    } catch (err) {
      console.warn("[CallMate Frontend] Could not fully clear .next cache:", err?.message || err);
    }
  }

  const nextBin = path.join(frontendDir, "node_modules", "next", "dist", "bin", "next");
  // Avoid Windows Next.js 15 Turbopack _buildManifest.js.tmp ENOENT race; allow opt-in via NEXT_USE_TURBOPACK=1
  const useTurbopack = process.platform !== "win32" || process.env.NEXT_USE_TURBOPACK === "1";
  const nextArgs = useTurbopack
    ? [nextBin, "dev", "--turbopack", "-p", String(targetPort)]
    : [nextBin, "dev", "-p", String(targetPort)];
  const childEnv = { ...process.env };

  if (useHttps) {
    const certsDir = path.join(repoRoot, "certs");
    const certPath = path.join(certsDir, "localhost.pem");
    const keyPath = path.join(certsDir, "localhost-key.pem");
    const caPath = path.join(certsDir, "callmate-local-ca.pem");
    if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
      nextArgs.push("--experimental-https", "--experimental-https-cert", certPath, "--experimental-https-key", keyPath);
      if (fs.existsSync(caPath)) {
        nextArgs.push("--experimental-https-ca", caPath);
      }
      childEnv.USE_HTTPS = "true";
      console.log(`[CallMate Frontend] HTTPS enabled using SAN certificate: ${certPath}`);
    } else {
      nextArgs.push("--experimental-https");
      childEnv.USE_HTTPS = "true";
      console.log("[CallMate Frontend] HTTPS enabled using Next.js auto-generated self-signed certificate.");
    }
  }

  const child = spawn(
    process.execPath,
    nextArgs,
    {
      cwd: frontendDir,
      stdio: "inherit",
      env: childEnv,
    }
  );

  const forwardSignal = (sig) => {
    if (!child.killed) {
      child.kill(sig);
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

main();
