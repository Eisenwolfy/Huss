import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { readFormPdf } from "@/lib/forms/store";

export async function GET(request: NextRequest, { params }: RouteContext<"/api/forms/[id]">) {
  if (!(await getCurrentUser())) return Response.json({ error: "Sign in to continue." }, { status: 401 });
  const { id } = await params;
  const draft = request.nextUrl.searchParams.get("draft") === "1" && process.env.NODE_ENV !== "production";
  const pdf = await readFormPdf(id, draft ? "draft" : "approved");
  if (!pdf) return Response.json({ error: "No such form." }, { status: 404 });
  return new Response(pdf as BodyInit, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${request.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${id}.pdf"`,
      "x-content-type-options": "nosniff",
      "cache-control": draft ? "no-store" : "private, max-age=3600",
    },
  });
}
