import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({ error: "Administra la versión desde Super Admin." }, { status: 410 });
}
