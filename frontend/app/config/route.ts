export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ apiUrl: process.env.API_PUBLIC_URL || "http://127.0.0.1:8000" });
}
