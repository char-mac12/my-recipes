import { createClient } from "npm:@supabase/supabase-js@2.121.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Only fetch ordinary public websites
function allowed(u: URL) {
  const h = u.hostname.replace(/\.+$/, ""); // "localhost." means the same as "localhost"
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
    if (!res.ok) throw new Error(`The website refused (${res.status}). Paste the recipe text instead.`);
    let html = "", decoder: TextDecoder | undefined;
    for await (const chunk of res.body ?? []) {
      decoder ??= decoderFor(res.headers.get("content-type"), chunk);
      html += decoder.decode(chunk, { stream: true });
      if (html.length > 3_000_000) break;
    }
    return { html, address: u.href };
  }
  throw new Error("Too many redirects");
}

// Some older sites don't use UTF-8, which would garble letters like é
function decoderFor(type: string | null, start: Uint8Array) {
  const pattern = /charset\s*=\s*["']?([\w-]+)/i;
  const name = pattern.exec(type ?? "")?.[1] ?? pattern.exec(new TextDecoder("latin1").decode(start.slice(0, 4096)))?.[1];
  try { return new TextDecoder(name ?? "utf-8"); } catch { return new TextDecoder(); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, req.headers.get("apikey") ?? "");
  const { data } = await supabase.auth.getUser(token);
  if (!data.user) return reply({ error: "Please sign in" }, 401);
  try {
    const { url } = await req.json();
    const page = await getPage(url);
    const recipe = parseRecipe(page.html, page.address);
    return recipe ? reply({ recipe }) : reply({ error: "No recipe found on that page. Paste the text instead." });
  } catch (e) {
    const slow = (e as Error).name === "TimeoutError";
    return reply({ error: slow ? "The website took too long to answer. Try again in a minute." : (e as Error).message });
  }
});

function parseRecipe(html: string, address: string): any {
  const found: any[] = [];
  for (const [, raw] of html.matchAll(/<script[^>]*type\s*=\s*["']?application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    find(readJson(raw), found);
  }
  let best = pick(found.map(r => tidy(r, address)));
  // older sites mark up the page itself instead
  if (!best?.ingredients || !best.steps) best = pick([best, tidy(microdata(html), address)]);
  if (!best?.ingredients && !best?.steps) return null; // a name on its own isn't a recipe
  best.title ||= clean(meta(html, "og:title"));
  best.image ||= picture(meta(html, "og:image"), address);
  return best;
}
// the most complete recipe on the page; the first one if there's a tie
function pick(recipes: any[]) {
  const score = (r: any) => (r.ingredients ? 2 : 0) + (r.steps ? 2 : 0) + (r.title ? 1 : 0);
  return recipes.filter(r => r && score(r)).reduce((a, b) => a && score(a) >= score(b) ? a : b, null);
}
function tidy(r: any, address: string) {
  if (!r) return null;
  const nutrition = [r.nutrition].flat()[0];
  const facts = Object.fromEntries(Object.entries({ calories: "calories", protein: "proteinContent",
    carbs: "carbohydrateContent", fat: "fatContent", fibre: "fiberContent" })
    .map(([key, field]) => [key, clean(nutrition?.[field])]).filter(([, value]) => value));
  return {
    ...(Object.keys(facts).length ? { nutrition: facts } : {}),
    title: clean(r.name),
    image: picture(r.image, address),
    servings: servings(r.recipeYield ?? r.yield),
    prep_time: duration(r.prepTime),
    cook_time: duration(r.cookTime),
    total_time: duration(r.totalTime),
    ingredients: textLines(r.recipeIngredient ?? r.ingredients).join("\n"),
    steps: splitSteps(textLines(r.recipeInstructions)).join("\n"),
  };
}

// Reads recipe data, allowing for the mistakes websites often make in it
function readJson(raw: string) {
  const text = raw.replace(/^\s*(?:\/\/|\/\*)?\s*<!(?:\[CDATA\[|--)\s*(?:\*\/)?/, "")
    .replace(/(?:\/\/|\/\*)?\s*(?:\]\]|--)>\s*(?:\*\/)?\s*$/, "").trim().replace(/;$/, "");
  const inText = /"(?:[^"\\]|\\[\s\S])*"/g;
  const fixes = [
    (t: string) => t,
    // line breaks and stray backslashes inside the text
    (t: string) => t.replace(inText, x => x.replace(/[\u0000-\u001f]/g, c => c === "\n" ? "\\n" : " ")
      .replace(/\\(u[0-9a-f]{4}|[\s\S])/gi, (m, c) => /^(u.{4}|["\\/bfnrt])$/i.test(c) ? m : c)),
    // a comma after the last item
    (t: string) => t.replace(/"(?:[^"\\]|\\[\s\S])*"|,(?=\s*[}\]])/g, m => m === "," ? "" : m),
  ];
  let t = text;
  for (const fix of fixes) {
    t = fix(t);
    try { return JSON.parse(t); } catch { /* try the next fix */ }
  }
  return null;
}
function find(node: any, found: any[], depth = 0) {
  if (!node || typeof node !== "object" || depth > 30) return;
  if ([node["@type"]].flat().some(t => /(^|[/:])Recipe$/.test(t))) found.push(node);
  else for (const v of Object.values(node)) find(v, found, depth + 1);
}

// Older style: <li itemprop="recipeIngredient">2 eggs</li>
function microdata(html: string) {
  const start = html.search(/itemtype\s*=\s*["']?https?:\/\/(?:www\.)?schema\.org\/Recipe\b/i);
  if (start < 0) return null;
  const page = html.slice(start, start + 1_000_000).replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, "");
  const all = (name: string) => {
    const values: string[] = [];
    const tag = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\bitemprop\\s*=\\s*["']?(?:\\w+ )*${name}(?: \\w+)*["']?(?=[\\s/>])(?:"[^"]*"|'[^']*'|[^"'>])*>`, "gi");
    let last = 0;
    for (const m of page.matchAll(tag)) {
      if (m.index < last) continue; // inside one we already have
      if (values.length >= 300) break;
      const value = attribute(m[0], "content") || attribute(m[0], "datetime") || (/^(img|a|link)$/i.test(m[1]) && (attribute(m[0], "src") || attribute(m[0], "href")));
      if (value) { values.push(value); continue; }
      const from = m.index + m[0].length, text = page.slice(from, from + 50_000);
      last = from + inside(text, m[1]);
      values.push(page.slice(from, last));
    }
    // line breaks in page code are only spaces; some pages also include the whole list twice
    const list = values.map(x => x.replace(/\s+/g, " ").trim()), half = list.length / 2;
    return half > 1 && list.slice(0, half).join("\n") === list.slice(half).join("\n") ? list.slice(0, half) : list;
  };
  const first = (name: string) => all(name)[0];
  const ingredients = all("recipeIngredient");
  return { name: first("name"), image: all("image"), recipeYield: first("recipeYield"), prepTime: first("prepTime"),
    cookTime: first("cookTime"), totalTime: first("totalTime"),
    recipeIngredient: ingredients.length ? ingredients : all("ingredients"), recipeInstructions: all("recipeInstructions"),
    nutrition: Object.fromEntries(["calories", "proteinContent", "carbohydrateContent", "fatContent", "fiberContent"].map(k => [k, first(k)])) };
}
// how far it is to the end of this element
function inside(text: string, tag: string) {
  const edge = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  for (let depth = 1, m; (m = edge.exec(text));) {
    depth += m[1] ? -1 : 1;
    if (!depth) return m.index;
  }
  return 0;
}
function attribute(tag: string, name: string) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? m[1] ?? m[2] ?? m[3] : "";
}
function meta(html: string, name: string) {
  for (const [tag] of html.matchAll(/<meta\b[^>]{0,3000}>/gi)) {
    if (attribute(tag, "property") === name || attribute(tag, "name") === name) return attribute(tag, "content");
  }
  return "";
}

// Every line of text in a list, a section or a block of page code
function textLines(s: any): string[] {
  if (!s) return [];
  if (Array.isArray(s)) return s.flatMap(textLines);
  if (typeof s === "object") {
    if (s.itemListElement) return textLines(s.itemListElement);
    return textLines(s.text || s.name || s.item);
  }
  return decode(decode(String(s))).replace(/(<(?:li|p|div|br|h\d)\b[^>]*>|<\/(?:li|p|div|h\d)>)/gi, "\n$1")
    .split(/\n/).map(clean).filter(line => /[\p{L}\p{N}]/u.test(line));
}
// Separates a method that arrives as one lump
function splitSteps(list: string[]) {
  const glued = /([\p{Ll}\d)°]{2}[.!?])(?=\p{Lu}\p{Ll})/gu; // "until cooked.Strain into"
  list = list.filter(x => !/^(step\s*)?\d+[.:)]?$/i.test(x)); // the app numbers the steps itself
  if (list.length > 1 && list.every((x, i) => x.startsWith(`${i + 1}.`))) list = list.map(x => x.replace(/^\d+\.\s*/, ""));
  if (list.length !== 1) return list.map(x => x.replace(glued, "$1 "));
  const numbered: string[] = [];
  let rest = list[0];
  for (let n = 1; ; n++) { // "1. Heat the oil 2. Add the onion"
    const at = new RegExp(`(?:^|[\\s.!?)])${n}[.)]\\s*(?=[^\\d\\s])`).exec(rest);
    if (!at || (n === 1 && at.index)) break;
    if (n > 1) numbered.push(rest.slice(0, at.index + (/^[.!?)]/.test(at[0]) ? 1 : 0)));
    rest = rest.slice(at.index + at[0].length);
  }
  if (numbered.length) return [...numbered, rest].map(x => x.trim().replace(glued, "$1 "));
  return list[0].replace(glued, "$1\n").split("\n");
}

function picture(image: any, address: string): string | null {
  for (const x of [image].flat(2)) {
    const link = typeof x === "string" ? x : [x?.url ?? x?.contentUrl].flat()[0];
    if (typeof link !== "string" || !link.trim()) continue;
    try {
      const u = new URL(decode(link.trim()), address); // fills in shortened addresses
      if (/^https?:$/.test(u.protocol)) return u.href;
    } catch { /* try the next one */ }
  }
  return null;
}
function servings(v: any): string {
  const all = [v].flat().map(x => x && typeof x === "object" ? [x.value, x.unitText].filter(Boolean).join(" ") : x)
    .map(x => clean(x).replace(/\b(undefined|null)\b/g, "").trim()).filter(Boolean);
  return all.pop() ?? "";
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", frac12: "½", frac14: "¼", frac34: "¾",
  deg: "°", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•", times: "×", eacute: "é",
  szlig: "ß", oslash: "ø", Oslash: "Ø", aelig: "æ", AElig: "Æ", oelig: "œ", ordm: "º", ordf: "ª", reg: "®", trade: "™", copy: "©" };
const ACCENTS: Record<string, string> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", ring: "\u030a", cedil: "\u0327", caron: "\u030c" };
// turns codes like &eacute; and &#233; into the real character
function decode(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    const accent = /^([a-z])(acute|grave|circ|uml|tilde|ring|cedil|caron)$/i.exec(e);
    return NAMED[e] ?? (accent ? (accent[1] + ACCENTS[accent[2].toLowerCase()]).normalize("NFC") : m);
  });
}
function clean(v: any): string {
  if (v == null || typeof v === "object") return "";
  // twice, because some sites encode their text twice
  return decode(decode(String(v))).replace(/<\/?[a-z][^>]*>/gi, " ").replace(/\s+/g, " ").trim();
}
function duration(d: any) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec([d].flat()[0] || "");
  if (!m) return "";
  const mins = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
  if (!mins) return "";
  const h = Math.floor(mins / 60), r = mins % 60;
  return [h && `${h} hr`, r && `${r} min`].filter(Boolean).join(" ");
}
