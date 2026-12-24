import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }

  try {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader) throw new Error("Missing Authorization header");
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) throw new Error("Unauthorized");

    const { data: profile } = await supabase
      .from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!profile || !["shopkeeper", "super_admin"].includes(profile.role)) {
      throw new Error("Forbidden");
    }

    const { image_base64, shop_id } = await request.json();
    if (!image_base64 || typeof image_base64 !== "string" || !shop_id) {
      throw new Error("Image and shop_id are required");
    }
    if (!image_base64.startsWith("data:image/")) throw new Error("Invalid image");

    const groqKey = Deno.env.get("GROQ_API_KEY");
    if (!groqKey) throw new Error("GROQ_API_KEY is not configured");

    if (profile.role === "shopkeeper") {
      const { data: ownedShop } = await supabase
        .from("shops").select("id").eq("id", shop_id).eq("owner_id", user.id).maybeSingle();
      if (!ownedShop) throw new Error("Forbidden");
    }

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${groqKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "qwen/qwen3.8-27b",
        response_format: { type: "json_object" },
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "Extract every purchased stock item from this Indian shop bill/parchi. Respond only with JSON: {\"items\":[{\"product_name\":\"\",\"category\":\"\",\"subcategory\":\"\",\"search_tags\":\"\",\"variant_label\":\"\",\"qty_to_add\":0,\"suggested_price\":0}]}" },
            { type: "image_url", image_url: { url: image_base64 } }
          ]
        }],
        temperature: 0
      })
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Groq request failed: ${detail}`);
    }
    const completion = await response.json();
    const content = completion.choices?.[0]?.message?.content || '{"items":[]}';
    const parsed = JSON.parse(content);
    return new Response(JSON.stringify({ items: parsed.items || [] }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    const status = message === "Unauthorized" ? 401 : message === "Forbidden" ? 403 : 400;
    return new Response(JSON.stringify({ error: message }), {
      status, headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
});
