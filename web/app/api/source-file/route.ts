import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { fileNameOf, findKnownLink } from "@/lib/knowledge/links";
import { prisma } from "@/lib/prisma";

const SIZE_LIMIT = 25 * 1024 * 1024;

const refuse = (status: number, error: string) => Response.json({ error }, { status });

export async function GET(request: NextRequest) {
  if (!(await getCurrentUser())) return refuse(401, "Sign in to continue.");

  const link = await findKnownLink(prisma, request.nextUrl.searchParams.get("url") ?? "");
  if (!link) return refuse(404, "That file is not one of Huss's sources.");

  let upstream: Response;
  try {
    upstream = await fetch(link.url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; Huss/1.0)", accept: "*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    return refuse(502, "The official site did not answer. Open the file there instead.");
  }
  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel();
    return refuse(502, `The official site answered ${upstream.status}. Open the file there instead.`);
  }
  if (Number(upstream.headers.get("content-length") ?? 0) > SIZE_LIMIT) {
    await upstream.body.cancel();
    return refuse(413, "That file is too large to pass on. Open it on the official site.");
  }

  const type = (upstream.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
  const inline = request.nextUrl.searchParams.get("show") === "1" && type === "application/pdf";
  const name = fileNameOf(link.url) || "download";
  return new Response(upstream.body, {
    headers: {
      "content-type": inline ? "application/pdf" : type === "text/html" ? "application/octet-stream" : type,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/"/g, "")}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
      "cache-control": "private, max-age=600",
    },
  });
}
