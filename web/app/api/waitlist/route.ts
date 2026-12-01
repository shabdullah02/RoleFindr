import { isValidEmail } from "@/lib/email";
import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid email" }, { status: 400 });
    }
    throw error;
  }

  const email =
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    "email" in body &&
    typeof body.email === "string"
      ? body.email.trim()
      : null;

  if (email === null || !isValidEmail(email)) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }

  // TODO: persistence — Django has no waitlist endpoint yet; add a Django 'waitlist' app later and proxy from here.
  return NextResponse.json({ ok: true });
}
