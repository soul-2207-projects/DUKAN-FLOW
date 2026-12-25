import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

async function handleRequest(request: Request) {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: "Supabase function secrets are not configured." }, 500);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Authorization bearer token is required." }, 401);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const token = authorization.slice("Bearer ".length);
  const { data: callerData, error: authError } = await callerClient.auth.getUser(token);
  if (authError || !callerData.user) return jsonResponse({ error: "Unauthorized." }, 401);

  const { data: callerProfile, error: roleError } = await callerClient
    .from("profiles")
    .select("role")
    .eq("id", callerData.user.id)
    .maybeSingle();
  if (roleError) return jsonResponse({ error: roleError.message }, 500);
  if (callerProfile?.role !== "super_admin") return jsonResponse({ error: "Forbidden." }, 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Request body must be valid JSON." }, 400);
  }
  if (typeof body !== "object" || body === null) {
    return jsonResponse({ error: "Request body must be a JSON object." }, 400);
  }

  const values = body as Record<string, unknown>;
  const email = typeof values.email === "string" ? values.email.trim().toLowerCase() : "";
  const password = typeof values.password === "string" ? values.password : "";
  const shopId = values.shop_id;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResponse({ error: "Enter a valid email address." }, 400);
  }
  if (password.length < 6) return jsonResponse({ error: "Password must be at least 6 characters." }, 400);
  if (shopId !== undefined && shopId !== null && shopId !== "" &&
    (typeof shopId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(shopId))) {
    return jsonResponse({ error: "shop_id must be a valid UUID." }, 400);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  let existingUser: { id: string; email?: string | null } | null = null;
  const perPage = 1000;
  for (let page = 1; ; page += 1) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
    if (error) return jsonResponse({ error: error.message }, 500);
    existingUser = data.users.find((user) => user.email?.toLowerCase() === email) || null;
    if (existingUser || data.users.length < perPage) break;
  }

  const created = existingUser === null;
  const userResult = created
    ? await adminClient.auth.admin.createUser({ email, password, email_confirm: true })
    : await adminClient.auth.admin.updateUserById(existingUser.id, { password, email_confirm: true });
  if (userResult.error) return jsonResponse({ error: userResult.error.message }, 400);
  const managedUser = userResult.data.user;
  if (!managedUser) return jsonResponse({ error: "Auth user operation did not return a user." }, 500);

  const { data: existingProfile, error: profileReadError } = await adminClient
    .from("profiles")
    .select("role")
    .eq("id", managedUser.id)
    .maybeSingle();
  if (profileReadError) return jsonResponse({ error: profileReadError.message }, 500);
  const role = existingProfile?.role === "super_admin" ? "super_admin" : "shopkeeper";
  const { error: profileWriteError } = await adminClient.from("profiles").upsert({
    id: managedUser.id,
    email,
    role
  }, { onConflict: "id" });
  if (profileWriteError) return jsonResponse({ error: profileWriteError.message }, 500);

  if (typeof shopId === "string" && shopId) {
    const { data: updatedShop, error: shopError } = await adminClient
      .from("shops")
      .update({ owner_id: managedUser.id, owner_email: email })
      .eq("id", shopId)
      .select("id")
      .maybeSingle();
    if (shopError) {
      const ownerIdMissing = /owner_id.*(column|schema cache)|(column|schema cache).*owner_id/i.test(shopError.message);
      if (!ownerIdMissing) return jsonResponse({ error: shopError.message }, 500);
      const { data: emailUpdatedShop, error: emailUpdateError } = await adminClient
        .from("shops")
        .update({ owner_email: email })
        .eq("id", shopId)
        .select("id")
        .maybeSingle();
      if (emailUpdateError) return jsonResponse({ error: emailUpdateError.message }, 500);
      if (!emailUpdatedShop) return jsonResponse({ error: "Shop not found." }, 404);
    } else if (!updatedShop) {
      return jsonResponse({ error: "Shop not found." }, 404);
    }
  }

  return jsonResponse({ ok: true, user_id: managedUser.id, email, created });
}

Deno.serve((request) => handleRequest(request).catch((error) => {
  console.error("Unhandled manage-shop-auth request failure.", error instanceof Error ? error.message : "Unknown error");
  return jsonResponse({ error: "Internal server error." }, 500);
}));
