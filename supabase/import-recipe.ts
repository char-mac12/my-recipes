import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Only fetch ordinary public websites
function allowed(u: URL) {
  const h = u.hostname;
  return /^https?:$/.test(u.protocol) && !u.port && h.includes(".") &&
    !h.includes(":") && !/^[\d.]+$/.test(h) && !/\.(local|internal|localhost)$/.test(h);
}

async function getPage(url: string) {
  let u = new URL(url);
  for (let i = 0; i < 5; i++) {
    if (!allowed(u)) throw new Error("That address isn't allowed");
    const res = await fetch(u, {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MyRecipes/1.0)", Accept: "text/html" },
    });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) { u = new URL(next, u); continue; }
    if (!res.ok) throw new Error(`The website refused (${res.status})`);
    let html = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body!) {
      html += decoder.decode(chunk, { stream: true });
      if (html.length > 3_000_000) break;
    }
    return html;
  }
  throw new Error("Too many redirects");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, req.headers.get("apikey") ?? "");
  const { data } = await supabase.auth.getUser(token);
  if (!data.user) return reply({ error: "Please sign in" }, 401);
  try {
    const { url } = await req.json();
    const recipe = parseRecipe(await getPage(url));
    return recipe ? reply({ recipe }) : reply({ error: "No recipe found on that page. Paste the text instead." });
  } catch (e) {
    return reply({ error: (e as Error).message });
  }
});

function parseRecipe(html: string): any {
  const blocks = html.matchAll(/<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, raw] of blocks) {
    let data;
    try { data = JSON.parse(raw.trim()); } catch { continue; }
    const r = find(data);
    if (!r) continue;
    const image = [r.image].flat()[0];
    const facts = Object.fromEntries(Object.entries({ calories: "calories", protein: "proteinContent",
      carbs: "carbohydrateContent", fat: "fatContent", fibre: "fiberContent" })
      .map(([key, field]) => [key, clean(r.nutrition?.[field])]).filter(([, value]) => value));
    return {
      ...(Object.keys(facts).length ? { nutrition: facts } : {}),
      title: clean(r.name),
      image: (typeof image === "string" ? image : image?.url) || null,
      servings: clean([r.recipeYield].flat().pop()),
      prep_time: duration(r.prepTime),
      cook_time: duration(r.cookTime),
      total_time: duration(r.totalTime),
      ingredients: [r.recipeIngredient || r.ingredients || []].flat().map(clean).filter(Boolean).join("\n"),
      steps: steps(r.recipeInstructions).map(clean).filter(Boolean).join("\n"),
    };
  }
  return null;
}
function find(node: any): any {
  if (!node || typeof node !== "object") return null;
  if ([node["@type"]].flat().includes("Recipe")) return node;
  for (const v of Object.values(node)) { const f = find(v); if (f) return f; }
  return null;
}
function steps(s: any): any[] {
  if (!s) return [];
  if (typeof s === "string") return s.split(/\n|<\/p>|<\/li>|<br\s*\/?>/i);
  if (Array.isArray(s)) return s.flatMap(steps);
  if (s.itemListElement) return steps(s.itemListElement);
  return [s.text || s.name || ""];
}
function clean(v: any): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", frac12: "½", frac14: "¼", frac34: "¾", deg: "°" };
  return String(v ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] !== "#") return named[e] ?? m;
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/\s+/g, " ").trim();
}
function duration(d: any) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(d || "");
  if (!m) return "";
  const mins = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
  if (!mins) return "";
  const h = Math.floor(mins / 60), r = mins % 60;
  return [h && `${h} hr`, r && `${r} min`].filter(Boolean).join(" ");
}
