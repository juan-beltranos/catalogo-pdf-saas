import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { PlanId } from "../../../../lib/plans";

export const runtime = "nodejs";

const required = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta configurar ${name}`);
  return value;
};

const adminClient = () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) throw new Error("Falta configurar la URL de Supabase");
  return createClient(supabaseUrl, required("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
};

interface RegistrationOffer {
  id: string | null;
  plan: PlanId;
}

const tokenPlan = (token: string): PlanId | null => {
  const entries: Array<[PlanId, string | undefined]> = [
    ["basic", process.env.REGISTRATION_TOKEN_BASIC],
    ["pro", process.env.REGISTRATION_TOKEN_PRO],
    ["premium", process.env.REGISTRATION_TOKEN_PREMIUM],
    ["business", process.env.REGISTRATION_TOKEN_BUSINESS],
  ];
  return entries.find(([, configured]) => configured?.trim() && configured.trim() === token)?.[0] ?? null;
};

const resolveOffer = async (token: string): Promise<RegistrationOffer | null> => {
  if (!token) return null;
  const admin = adminClient();
  const result = await admin.from("registration_tokens")
    .select("id,plan,enabled,max_uses,used_count,expires_at")
    .eq("token_value", token).maybeSingle();
  if (!result.error && result.data) {
    const row = result.data;
    const expired = row.expires_at && Date.parse(row.expires_at) <= Date.now();
    const exhausted = row.max_uses !== null && row.used_count >= row.max_uses;
    if (!row.enabled || expired || exhausted) return null;
    return { id: row.id, plan: row.plan as PlanId };
  }
  // Compatibility while the database migration is being deployed.
  const legacyPlan = tokenPlan(token);
  return legacyPlan ? { id: null, plan: legacyPlan } : null;
};

export async function GET(request: NextRequest) {
  const offer = await resolveOffer(request.nextUrl.searchParams.get("token")?.trim() || "");
  return offer
    ? NextResponse.json({ valid: true, plan: offer.plan })
    : NextResponse.json({ valid: false, error: "El enlace de compra no es válido." }, { status: 404 });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const offer = await resolveOffer(token);

    if (!offer) {
      return NextResponse.json({ error: "Necesitas un enlace de compra válido para crear la cuenta." }, { status: 403 });
    }

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return NextResponse.json({ error: "Ingresa un correo electrónico válido." }, { status: 400 });
    }
    if (password.length < 8 || password.length > 72) {
      return NextResponse.json({ error: "La contraseña debe tener entre 8 y 72 caracteres." }, { status: 400 });
    }

    const admin = adminClient();
    if (offer.id) {
      const claim = await admin.rpc("claim_registration_token", { registration_token: token });
      if (claim.error) throw claim.error;
      const reserved = claim.data?.[0];
      if (!reserved) return NextResponse.json({ error: "El enlace de compra expiró o agotó sus usos." }, { status: 403 });
      offer.id = reserved.id;
      offer.plan = reserved.plan;
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: {
        plan: offer.plan,
        registration_token_id: offer.id,
      },
    });

    if (error) {
      if (offer.id) {
        const released = await admin.rpc("release_registration_token", { token_id: offer.id });
        if (released.error) console.error("Could not release registration token usage", released.error);
      }
      const duplicate = error.status === 422 || /already|registered|exists|duplicate/i.test(error.message);
      return NextResponse.json(
        { error: duplicate ? "Ya existe una cuenta registrada con este correo." : "No fue posible crear la cuenta." },
        { status: duplicate ? 409 : Math.min(599, Math.max(400, error.status || 500)) },
      );
    }

    return NextResponse.json({ created: true, userId: data.user.id, plan: offer.plan }, { status: 201 });
  } catch (error) {
    console.error("Registration route failed", error);
    return NextResponse.json({ error: "No fue posible crear la cuenta." }, { status: 500 });
  }
}
