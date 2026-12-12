import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { acceptsAuthHost } from "@/lib/authConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

// A delayed service worker check must never rotate or clear a later login's cookie.
// getServerSession(authOptions) in getCurrentUser does not forward Set-Cookie.
export async function GET(request: Request) {
  if (!acceptsAuthHost(request.headers.get("host"))) {
    return NextResponse.json({ error: "InvalidOrigin" }, { status: 403, headers });
  }
  const user = await getCurrentUser();
  return NextResponse.json({ owner: user?.id ?? null }, { headers });
}
