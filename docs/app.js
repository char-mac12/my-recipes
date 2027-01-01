const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const app = document.getElementById("app"), nav = document.getElementById("nav");
let recipes = [], categories = [], log = [], plan = [], wakeLock = null;
const newSearch = () => ({ terms: [], text: "", any: false });
const filter = { search: newSearch(), cat: "all", sort: "new", picked: new Set() };
const spinSearch = newSearch(); // the wheel keeps its own words

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k || k === 0));
  return e;
}
const btn = (text, onclick, cls = "") => el("button", { type: "button", textContent: text, onclick, className: cls });
let msgTimer;
function say(text, ms = 5000) {
  const m = document.getElementById("msg");
  clearTimeout(msgTimer);
  m.textContent = text || ""; m.hidden = !text;
  if (text) msgTimer = setTimeout(() => m.hidden = true, ms);
}
// iPhone keyboards slide over the page, so lift messages clear of them
const liftMessages = () => document.documentElement.style.setProperty("--keyboard", `${Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop)}px`);
for (const type of ["resize", "scroll"]) window.visualViewport?.addEventListener(type, liftMessages);
let listScreen = null, back = null; // the list you're on, and where "Back" should return to
function goBack() {
  const to = back || { render: home, y: 0 };
  to.render();
  scrollTo(0, to.y);
}
let titleWatch = null;
function page(tab, ...kids) {
  listScreen = null;
  titleWatch?.disconnect(); titleWatch = null;
  if (tab === "wheel" || tab === "add" || tab === "settings") back = null;
  wakeLock?.release(); wakeLock = null;
  document.querySelectorAll("dialog").forEach(d => d.remove());
  document.body.classList.toggle("login", tab === "login");
  app.replaceChildren(...kids.filter(Boolean));
  nav.hidden = tab === "login";
  for (const b of nav.children) b.classList.toggle("on", b.dataset.go === tab);
  scrollTo(0, 0);
}
// turns technical errors into something readable; the original is kept in the console
const ERRORS = [
  [/failed to fetch|load failed|networkerror|failed to send a request/i, "Can't connect. Check your internet and try again."],
  [/invalid login credentials/i, "That email or password isn't right."],
  [/jwt|not authenticated|please sign in|row-level security/i, "You've been signed out. Refresh the page and sign in again."],
  [/duplicate key.*categories/i, "You already have a category with that name."],
  [/duplicate key/i, "That's already saved."],
  [/column|schema cache|relation .* does not exist|could not find the/i, "The app's database needs an update. Run the latest SQL file in Supabase."],
  [/could not be decoded|createimagebitmap/i, "That picture couldn't be opened. Try a JPG or PNG."],
  [/payload too large|exceeded the maximum/i, "That picture is too big. Try a smaller one."],
  [/no recipe found/i, "Couldn't find a recipe on that page. You can fill it in below."],
  [/website refused|timed out|abort|too many redirects|non-2xx/i, "That website wouldn't let the app read it. You can fill the recipe in below."],
  [/address isn't allowed|invalid url/i, "That doesn't look like a recipe web page. Check the link."],
];
function friendly(error) {
  console.error(error);
  const text = `${error?.message ?? error}`;
  return ERRORS.find(([pattern]) => pattern.test(text))?.[1] || "Something went wrong. Please try again.";
}
const ok = ({ data, error }) => { if (error) { say(friendly(error)); throw error; } return data; };

const STARTERS = {
  Meals: ["Breakfast", "Lunch", "Dinner"],
  Cuisines: ["Indian", "Italian", "British", "Greek", "Chinese", "Japanese"],
  "Dietary Requirements": ["Vegetarian", "Vegan"],
};

// a missing table means a SQL file hasn't been run; anything else (signed out, no internet) gets the usual message
const notSetUp = (error, file) => /PGRST205|42P01|could not find the table|does not exist/i.test(`${error.code} ${error.message}`)
  ? `isn't set up yet: run supabase/${file}` : null;
async function load() {
  await db.auth.getSession(); // renews an expired sign-in first, e.g. when the phone has been asleep
  [recipes, categories] = await Promise.all([
    db.from("recipes").select("*").order("created_at", { ascending: false }).then(ok),
    db.from("categories").select("*").order("name").then(ok),
  ]);
  // nothing at all yet means a new account
  if (!recipes.length && !categories.length) {
    const rows = Object.entries(STARTERS).flatMap(([kind, names]) => names.map(name => ({ name, kind })));
    const added = await db.from("categories").insert(rows).select();
    categories = (added.data || []).sort((a, b) => a.name.localeCompare(b.name));
    if (added.error) console.error(added.error);
  }
  const { data, error } = await db.from("cook_log").select("*").order("cooked_on", { ascending: false }).order("created_at", { ascending: false });
  log = data || [];
  if (error) say(notSetUp(error, "diary.sql") ? "Diary " + notSetUp(error, "diary.sql") : friendly(error));
  const planned = await db.from("meal_plan").select("*").order("planned_on").order("created_at");
  plan = planned.data || [];
  if (planned.error && !error) say(notSetUp(planned.error, "update4.sql") ? "Meal planning " + notSetUp(planned.error, "update4.sql") : friendly(planned.error));
}

function login() {
  const email = el("input", { type: "email", placeholder: "Email", required: true, autocomplete: "username" });
  const password = el("input", { type: "password", placeholder: "Password", required: true, autocomplete: "current-password" });
  page("login",
    el("div", { className: "floaties", ariaHidden: "true" }, ...["🍕", "🥑", "🍰", "🌮", "🍜", "🍓", "🧄", "🥐"].map(f => el("span", {}, f))),
    el("div", { className: "welcome" },
      el("div", { className: "pan", ariaHidden: "true" }, "🍳"),
      el("h1", {}, "My Recipes"), el("p", {}, "What's cooking?"),
      el("form", { onsubmit: async e => {
        e.preventDefault();
        const { error } = await db.auth.signInWithPassword({ email: email.value, password: password.value });
        error ? say(friendly(error)) : start();
      } }, email, password, el("button", { className: "primary" }, "Let's cook"))));
}

const picture = (r, cls) => r.image
  ? el("img", { className: cls, src: r.image, alt: "", loading: "lazy", referrerPolicy: "no-referrer" })
  : el("div", { className: cls === "pic" ? "pic" : "" });

// "1 hr 30 min" -> 90, used for sorting by time
function minutes(t) {
  const h = /(\d+)\s*h/i.exec(t || ""), m = /(\d+)\s*m/i.exec(t || "");
  return h || m ? (h ? h[1] * 60 : 0) + (m ? +m[1] : 0) : Infinity;
}
// total time, or prep + cook when only those are filled in
function totalMinutes(r) {
  const total = minutes(r.total_time);
  if (total !== Infinity) return total;
  const parts = [minutes(r.prep_time), minutes(r.cook_time)].filter(m => m !== Infinity);
  return parts.length ? parts.reduce((a, b) => a + b) : Infinity;
}
// 75 -> "1 hr 15 min"
const niceTime = m => m === Infinity ? "" : [m >= 60 && `${Math.floor(m / 60)} hr`, m % 60 && `${m % 60} min`].filter(Boolean).join(" ");
// a little menu that opens under the button that opened it
function menu(anchor, title, items) {
  const box = anchor.getBoundingClientRect();
  const d = el("dialog", { className: "menu", onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } },
    el("div", { role: "menu", ariaLabel: title }, title && el("p", {}, title),
      ...items.map(([text, action, cls = ""]) => {
        const b = btn(text, () => { d.close(); action(); }, cls);
        b.setAttribute("role", cls.includes("on") ? "menuitemradio" : "menuitem");
        if (cls.includes("on")) { b.ariaChecked = "true"; b.append(ic("done")); }
        return b;
      })));
  document.body.append(d);
  d.style.top = `${box.bottom + 6}px`;
  d.style.right = `${Math.max(8, innerWidth - box.right)}px`;
  d.showModal();
  return d;
}
const tried = r => log.some(x => x.recipe_id === r.id);
const inCategory = (r, cat) => cat === "all" || (cat === "fav" ? r.favourite : cat === "try" ? !tried(r) : r.category_ids.includes(cat));

async function toggleFavourite(r) {
  ok(await db.from("recipes").update({ favourite: !r.favourite }).eq("id", r.id));
  r.favourite = !r.favourite;
}

// which heading a category sits under, worked out from its name
const MEALS = ["breakfast", "quick breakfasts", "lunch", "dinner", "starter", "side dish", "salad side", "snack", "nosh", "dessert", "drinks", "cocktail", "cocktails", "dip", "sauce"];
const BUILT_IN = ["Meals", "Dishes", "Cuisines", "Other"];
// built-in headings plus any you've made; "Other" stays last
const groups = () => ["Meals", "Dishes", "Cuisines",
  ...[...new Set(categories.map(c => c.kind).filter(k => k && !BUILT_IN.includes(k)))].sort(), "Other"];
function group(c) {
  if (c.kind) return c.kind;
  const n = c.name.toLowerCase();
  return MEALS.includes(n) ? "Meals" : ["baking", "curry", "fruit salad"].includes(n) ? "Dishes" : n.endsWith("cuisine") ? "Cuisines" : "Other";
}

// collapsible groups of tick boxes; "chosen" is a Set of category ids
function categoryBoxes(chosen, onchange = () => {}) {
  return el("div", { className: "groups" }, ...groups().map(name => {
    const items = categories.filter(c => group(c) === name);
    if (!items.length) return null;
    const count = el("span"), update = () => { const n = items.filter(c => chosen.has(c.id)).length; count.textContent = n ? ` (${n})` : ""; };
    update();
    return el("details", { open: items.some(c => chosen.has(c.id)) }, el("summary", {}, name, count),
      ...items.map(c => el("label", { className: "check" }, el("input", { type: "checkbox", checked: chosen.has(c.id),
        onchange: e => { e.target.checked ? chosen.add(c.id) : chosen.delete(c.id); update(); onchange(); } }), c.name)));
  }).filter(Boolean));
}

// ticks in the same group widen the results (Italian or Thai); different groups narrow them (Italian dinners)
function matchesPicked(r, picked = filter.picked) {
  return groups().every(g => {
    const wanted = categories.filter(c => picked.has(c.id) && group(c) === g);
    return !wanted.length || wanted.some(c => r.category_ids.includes(c.id));
  });
}

// Categories first, then the quick filters, all on one line that scrolls sideways
function chips(current, pick, search = filter.search) {
  const picked = categories.filter(c => filter.picked.has(c.id));
  const cats = el("button", { type: "button", className: "chip catbtn" + (picked.length ? " on" : ""), onclick: () => categorySheet(current, pick, search) },
    ic("filter"), picked.length ? `Categories (${picked.length})` : "Categories", ic("chev"));
  const quick = [["all", "All"], ["fav", "Favourites"], ["try", "Want to try"]].map(([id, name]) => {
    const b = btn(name, () => { if (id === "all") filter.picked.clear(); pick(id); }, "chip" + (current === id ? " on" : ""));
    if (id === "fav") b.prepend(ic("heart", true));
    b.ariaPressed = String(current === id);
    return b;
  });
  return el("div", null,
    el("div", { className: "chips" }, cats, el("span", { className: "divider", ariaHidden: "true" }), ...quick),
    picked.length > 0 && el("div", { className: "row" }, ...picked.map(c =>
      btn(c.name + " ✕", () => { filter.picked.delete(c.id); pick(current); }, "chip"))));
}

// slides up from the bottom; tap categories on and off, and the button says how many recipes you'll get
function categorySheet(current, pick, search) {
  const chosen = new Set(filter.picked);
  const sizes = new Map(categories.map(c => [c.id, recipes.filter(r => r.category_ids.includes(c.id)).length]));
  const body = el("div", { className: "catbody" });
  const show = el("button", { type: "button", className: "primary", onclick: () => { filter.picked = chosen; d.close(); pick(current); } });
  const draw = () => {
    body.replaceChildren(...groups().map(g => {
      const items = categories.filter(c => group(c) === g);
      return items.length > 0 && el("section", {}, el("h3", {}, g), el("div", { className: "catchips" }, ...items.map(c => {
        const on = chosen.has(c.id);
        const b = el("button", { type: "button", className: "chip" + (on ? " on" : ""), ariaPressed: String(on),
          onclick: () => { on ? chosen.delete(c.id) : chosen.add(c.id); draw(); } },
          on && ic("done"), g === "Cuisines" ? c.name.replace(/\s+cuisine$/i, "") : c.name, el("small", {}, sizes.get(c.id)));
        return b;
      })));
    }).filter(Boolean));
    const n = recipes.filter(r => inCategory(r, current) && matchesPicked(r, chosen) && matchesSearch(r, search)).length;
    show.textContent = n ? `Show ${n} recipe${n === 1 ? "" : "s"}` : "Nothing matches";
    show.disabled = !n;
  };
  const d = el("dialog", { className: "sheet cats", onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } },
    el("div", {}, el("i", { className: "grab", ariaHidden: "true" }),
      el("header", {}, el("h2", {}, "Categories"), btn("Clear", () => { chosen.clear(); draw(); })),
      body, el("footer", {}, show)));
  draw();
  document.body.append(d);
  d.showModal();
}

// looks in the name, ingredients and category names
function matchesSearch(r, state) {
  const words = [...state.terms, state.text].map(w => w.trim().toLowerCase()).filter(Boolean);
  if (!words.length) return true;
  const hay = [r.title, r.ingredients, ...categories.filter(c => r.category_ids.includes(c.id)).map(c => c.name)].join("\n").toLowerCase();
  return state.any ? words.some(w => hay.includes(w)) : words.every(w => hay.includes(w));
}

// a search box where Enter or a comma turns a word into a tag
function wordSearch(state, onchange) {
  const input = el("input", { type: "search", ariaLabel: "Search", value: state.text, enterKeyHint: "enter" });
  const clear = btn("✕", () => { state.terms = []; state.text = input.value = ""; update(); input.focus(); }, "clear");
  clear.ariaLabel = "Clear search";
  const tags = el("div", { className: "row" }), help = el("small", { className: "hint" });
  const add = words => {
    for (const w of words.map(w => w.trim()).filter(Boolean))
      if (!state.terms.some(t => t.toLowerCase() === w.toLowerCase())) state.terms.push(w);
  };
  const mode = (any, text) => {
    const b = btn(text, () => { state.any = any; update(); }, "chip" + (state.any === any ? " on" : ""));
    b.ariaPressed = String(state.any === any);
    return b;
  };
  function update() {
    clear.hidden = !state.terms.length && !state.text;
    input.placeholder = state.terms.length ? "Add another word" : "Search, e.g. lemon, chicken";
    tags.replaceChildren(...state.terms.map(t => {
      const b = btn(t + " ✕", () => { state.terms = state.terms.filter(x => x !== t); update(); }, "chip tag");
      b.ariaLabel = `Remove ${t}`;
      return b;
    }), ...(state.terms.length > 1 ? [el("span", { className: "match" }, "Match ", mode(false, "all words"), mode(true, "any word"))] : []));
    tags.hidden = !state.terms.length;
    help.textContent = state.text ? "Press Enter or type a comma to add another word" : "";
    onchange();
  }
  input.oninput = () => {
    const parts = input.value.split(",");
    state.text = parts.pop();
    if (parts.length) { add(parts); input.value = state.text = state.text.trimStart(); }
    update();
  };
  input.onkeydown = e => {
    if (e.key === "Enter") { e.preventDefault(); add([input.value]); state.text = input.value = ""; update(); }
  };
  update();
  return el("div", null, el("div", { className: "search" }, ic("search"), input, clear), help, tags);
}

const SORTS = [["new", "Recently saved"], ["old", "Oldest saved"], ["az", "A to Z"], ["za", "Z to A"], ["quick", "Quickest"]];
function home() {
  const grid = el("div", { className: "grid" }), count = el("p", { className: "count" });
  const sorts = {
    new: (a, b) => b.created_at.localeCompare(a.created_at),
    old: (a, b) => a.created_at.localeCompare(b.created_at),
    az: (a, b) => a.title.localeCompare(b.title),
    za: (a, b) => b.title.localeCompare(a.title),
    quick: (a, b) => totalMinutes(a) - totalMinutes(b) || 0,
  };
  const draw = () => {
    const found = recipes
      .filter(r => inCategory(r, filter.cat) && matchesPicked(r) && matchesSearch(r, filter.search))
      .sort(sorts[filter.sort]);
    count.textContent = found.length === recipes.length ? `${recipes.length} recipe${recipes.length === 1 ? "" : "s"}` : `${found.length} of ${recipes.length} recipes`;
    grid.replaceChildren(...found.map(r => el("div", { className: "card", onclick: () => view(r) },
      picture(r, "pic"),
      el("span", {}, el("strong", {}, r.title), cardTime(r) && el("small", {}, ic("clock"), cardTime(r))),
      el("button", { className: "heart", type: "button", ariaLabel: "Favourite", ariaPressed: String(!!r.favourite), textContent: r.favourite ? "♥" : "♡",
        style: "background:none;border:0", onclick: async e => { e.stopPropagation(); await toggleFavourite(r); draw(); } }))));
    if (!found.length) grid.replaceChildren(el("p", {}, recipes.length ? "Nothing matches." : "No recipes yet. Tap Add to save your first."));
  };
  const label = () => SORTS.find(([k]) => k === filter.sort)[1];
  const sort = el("button", { type: "button", className: "sortbtn", ariaLabel: `Sort: ${label()}`,
    onclick: () => menu(sort, "Sort by", SORTS.map(([k, text]) => [text, () => { filter.sort = k; home(); }, k === filter.sort ? "on" : ""])) },
    ic("sort"), label());
  page("home", el("div", { className: "listhead" }, el("div", null, el("h1", {}, "My Recipes"), count), sort),
    wordSearch(filter.search, () => draw()),
    chips(filter.cat, id => { filter.cat = id; home(); }), grid);
  listScreen = home;
}
// what the card shows: the total time, or prep + cook
const cardTime = r => r.total_time || niceTime(totalMinutes(r));

function shareText(r) {
  return [r.title, r.servings && "Serves: " + r.servings, "", "Ingredients", r.ingredients, "", "Method", r.steps,
    r.source_url && "\n" + r.source_url].filter(x => typeof x === "string").join("\n");
}
async function share(r) {
  try {
    if (navigator.share) await navigator.share({ title: r.title, text: shareText(r) });
    else { await navigator.clipboard.writeText(shareText(r)); say("Recipe copied"); }
  } catch (e) { if (e.name !== "AbortError") say("Couldn't share that"); }
}

function closeButton(onclick, cls) {
  const b = btn("✕", onclick, cls);
  b.ariaLabel = "Close";
  return b;
}

function modal(...kids) {
  const d = el("dialog", { onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } },
    el("div", {}, closeButton(() => d.close(), "x"), ...kids));
  document.body.append(d);
  d.showModal();
  return d;
}

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time
const niceDate = d => new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const stars = n => n ? "★".repeat(n) + "☆".repeat(5 - n) : "";

// add a new diary entry, or edit an existing one
function logForm(entry, done) {
  let rating = entry.rating || 0;
  const date = el("input", { type: "date", required: true, value: entry.cooked_on || today(), max: today() });
  const note = el("textarea", { rows: 3, value: entry.note || "", placeholder: "e.g. made it for friends" });
  const picker = el("div", { className: "stars" });
  const drawStars = () => picker.replaceChildren(...[1, 2, 3, 4, 5].map(n => {
    const b = btn(n <= rating ? "★" : "☆", () => { rating = rating === n ? 0 : n; drawStars(); });
    b.ariaLabel = `${n} stars`; b.ariaPressed = String(n <= rating);
    return b;
  }));
  drawStars();
  const file = el("input", { type: "file", accept: "image/*" });
  const save = el("button", { className: "primary" }, "Save");
  const problem = el("p", { className: "problem", role: "alert" });
  const recipe = recipes.find(x => x.id === entry.recipe_id); // gone if it was deleted
  const tweaks = recipe && el("textarea", { rows: 3, value: recipe.tweaks || "", placeholder: "e.g. less chilli, 10 mins longer" });
  const d = modal(el("small", {}, entry.id ? "Edit diary entry" : "New diary entry"), el("h2", {}, entry.title),
    el("form", { onsubmit: async e => {
      e.preventDefault();
      save.disabled = true;
      const row = { cooked_on: date.value, rating: rating || null, note: note.value.trim() };
      try {
        if (file.files[0]) row.photo = await uploadPhoto(file.files[0]);
        ok(await (entry.id ? db.from("cook_log").update(row).eq("id", entry.id)
          : db.from("cook_log").insert({ ...row, recipe_id: entry.recipe_id, title: entry.title })));
        if (recipe && tweaks.value.trim() !== (recipe.tweaks || "")) await saveTweaks(recipe, tweaks.value);
        if (entry.planId) ok(await db.from("meal_plan").delete().eq("id", entry.planId));
        await load(); d.close(); say("Saved to your diary"); done();
        if (row.photo) dropPhoto(entry.photo);
      } catch (err) { problem.textContent = friendly(err); save.disabled = false; }
    } }, el("label", {}, "Date", date), el("p", {}, "Rating (optional)"), picker, el("label", {}, "About this time (optional)", note),
      recipe && el("label", {}, "My tweaks for next time (saved on the recipe)", tweaks),
      el("label", {}, entry.photo ? "Replace your photo" : "Your photo (optional)", file),
      problem, el("div", { className: "row actions" }, btn("Cancel", () => d.close()), save)));
}

// things to do differently next time, pinned near the top of the recipe
async function saveTweaks(r, text) {
  ok(await db.from("recipes").update({ tweaks: text.trim() }).eq("id", r.id));
  r.tweaks = text.trim();
}

function tweaksForm(r, done) {
  const text = el("textarea", { rows: 5, value: r.tweaks || "", ariaLabel: "My tweaks", placeholder: "e.g. less chilli, 10 mins longer" });
  const save = el("button", { className: "primary" }, "Save");
  const problem = el("p", { className: "problem", role: "alert" });
  const d = modal(el("small", {}, "My tweaks"), el("h2", {}, r.title),
    el("form", { onsubmit: async e => {
      e.preventDefault();
      save.disabled = true;
      try { await saveTweaks(r, text.value); d.close(); done(); }
      catch (err) { problem.textContent = friendly(err); save.disabled = false; }
    } }, text, problem, el("div", { className: "row actions" }, btn("Cancel", () => d.close()), save)));
}

const iso = d => d.toLocaleDateString("en-CA");
const diaryState = { mode: "list", month: null, day: null };
// redraw without jumping back to the top
const redrawDiary = () => { const y = scrollY; diary(); scrollTo(0, y); };

const addDays = n => iso(new Date(Date.now() + n * 864e5));

async function savePlan(row, id) {
  ok(await (id ? db.from("meal_plan").update(row).eq("id", id) : db.from("meal_plan").insert(row)));
  await load();
}

// pick a date for a recipe, or move something already planned
function planForm(item, done) {
  const existing = item.planned_on ? item : null;
  const date = el("input", { type: "date", required: true, min: today(), value: existing?.planned_on || addDays(1) });
  const save = el("button", { className: "primary" }, "Save");
  const d = modal(el("small", {}, existing ? "Move meal" : "Plan a meal"), el("h2", {}, item.title),
    el("form", { onsubmit: async e => {
      e.preventDefault();
      save.disabled = true;
      try {
        await savePlan(existing ? { planned_on: date.value } : { recipe_id: item.id, title: item.title, planned_on: date.value }, existing?.id);
        d.close(); say(`Planned for ${niceDate(date.value)}`); done();
      } catch { save.disabled = false; }
    } }, el("label", {}, "Day", date), el("div", { className: "row actions" }, btn("Cancel", () => d.close()), save)));
}

// "Today", "Yesterday", "Sun 27 Dec", or with the year when it isn't this year
function shortDate(d) {
  if (d === today()) return "Today";
  if (d === addDays(-1)) return "Yesterday";
  if (d === addDays(1)) return "Tomorrow";
  const opts = { weekday: "short", day: "numeric", month: "short" };
  if (d.slice(0, 4) !== today().slice(0, 4)) opts.year = "numeric";
  return new Date(d + "T12:00").toLocaleDateString("en-GB", opts);
}
const thumb = image => image ? el("img", { className: "thumb", src: image, alt: "", loading: "lazy", referrerPolicy: "no-referrer" })
  : el("span", { className: "thumb none", ariaHidden: "true" }, "🍽");

// one slim row in the diary: photo, name, date, stars, note; ⋯ for the rest
function entryRow(x, showDate = true) {
  const r = recipes.find(r => r.id === x.recipe_id);
  const remove = async () => {
    if (!confirm("Delete this diary entry?")) return;
    ok(await db.from("cook_log").delete().eq("id", x.id));
    await load(); redrawDiary(); dropPhoto(x.photo);
  };
  const more = iconBtn("more", `More for ${x.title}`, () => menu(more, x.title, [
    r && ["Open recipe", () => view(r)], ["Edit", () => logForm(x, redrawDiary)], ["Delete", remove, "danger"]].filter(Boolean)), "plain");
  return el("article", { className: "entryrow" },
    el("button", { type: "button", className: "entrymain", onclick: () => r ? view(r) : logForm(x, redrawDiary) },
      thumb(x.photo || r?.image),
      el("span", { className: "rowtext" }, el("strong", {}, x.title),
        el("small", {}, showDate ? shortDate(x.cooked_on) : "Made", x.rating && el("span", { className: "stars", ariaLabel: `${x.rating} out of 5` }, " · ", stars(x.rating))),
        x.note && el("small", { className: "note" }, `“${x.note}”`))),
    more);
}

// a planned meal: open it, mark it made, move it or remove it
function planRow(p) {
  const r = recipes.find(r => r.id === p.recipe_id);
  const more = iconBtn("more", `More for ${p.title}`, () => menu(more, p.title, [
    r && ["Open recipe", () => view(r)],
    p.planned_on <= today() && ["I made this", () => logForm({ recipe_id: p.recipe_id, title: p.title, cooked_on: p.planned_on, planId: p.id }, redrawDiary)],
    ["Move to another day", () => planForm(p, redrawDiary)],
    ["Remove", async () => { ok(await db.from("meal_plan").delete().eq("id", p.id)); await load(); redrawDiary(); }, "danger"]].filter(Boolean)), "plain");
  return el("article", { className: "entryrow planned" },
    el("button", { type: "button", className: "entrymain", onclick: () => r ? view(r) : planForm(p, redrawDiary) },
      thumb(r?.image), el("span", { className: "rowtext" }, el("strong", {}, p.title), el("small", {}, "Planned"))),
    more);
}

function comingUp() {
  const next = plan.filter(p => p.planned_on >= today()).slice(0, 10);
  const openDay = day => { diaryState.mode = "calendar"; diaryState.day = day; diaryState.month = day.slice(0, 7); diary(); };
  const add = el("button", { type: "button", className: "upcard add" + (next.length ? "" : " wide"), ariaLabel: "Plan a meal", onclick: () => openDay(addDays(1)) },
    ic("plus"), !next.length && "Plan a meal");
  return el("section", { className: "coming" }, el("h3", { className: "label" }, "Coming up"),
    el("div", { className: "upcards" }, ...next.map(p => {
      const r = recipes.find(r => r.id === p.recipe_id), d = new Date(p.planned_on + "T12:00");
      return el("button", { type: "button", className: "upcard", onclick: () => openDay(p.planned_on) },
        el("span", { className: "upimg" }, thumb(r?.image),
          el("span", { className: "badge" }, el("small", {}, d.toLocaleDateString("en-GB", { weekday: "short" })), String(d.getDate()))),
        el("span", { className: "uptitle" }, p.title));
    }), add));
}

// choose what you cooked, then fill in the usual diary box
function pickRecipe(day, planning = false) {
  const results = el("div", { className: "picklist" });
  const search = el("input", { type: "search", placeholder: "Search your recipes", ariaLabel: "Search your recipes", oninput: () => draw() });
  const choose = async (recipe_id, title) => {
    d.close();
    if (!planning) return logForm({ recipe_id, title, cooked_on: day }, redrawDiary);
    await savePlan({ recipe_id, title, planned_on: day }); redrawDiary();
  };
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    // with nothing typed, offer what you've cooked recently, then your favourites
    const recent = log.map(x => recipes.find(r => r.id === x.recipe_id)).filter(Boolean);
    const found = q ? recipes.filter(r => r.title.toLowerCase().includes(q))
      : [...new Set([...recent, ...recipes.filter(r => r.favourite), ...recipes])];
    results.replaceChildren(
      ...found.slice(0, q ? 30 : 8).map(r => btn(r.title, () => choose(r.id, r.title))),
      ...(q ? [btn(`+ Add “${search.value.trim()}” without a recipe`, () => choose(null, search.value.trim()), "plain")] : []));
  };
  const d = modal(el("small", {}, niceDate(day)), el("h2", {}, planning ? "What are you planning?" : "What did you make?"), search, results,
    el("div", { className: "row actions" }, btn("Cancel", () => d.close())));
  draw();
}

function calendar() {
  const box = el("div", { className: "calwrap" });
  const now = today();
  diaryState.day ||= now;
  diaryState.month ||= diaryState.day.slice(0, 7);
  const draw = () => {
    const [y, m] = diaryState.month.split("-").map(Number);
    const first = new Date(y, m - 1, 1, 12), length = new Date(y, m, 0).getDate();
    const goTo = step => {
      const month = iso(new Date(y, m - 1 + step, 1, 12)).slice(0, 7);
      diaryState.month = month;
      diaryState.day = month === now.slice(0, 7) ? now : month + "-01";
      draw();
    };
    const previous = iconBtn("back", "Previous month", () => goTo(-1)), next = iconBtn("right", "Next month", () => goTo(1));
    next.disabled = diaryState.month >= addDays(365).slice(0, 7);
    const cells = ["M", "T", "W", "T", "F", "S", "S"].map(d => el("small", { ariaHidden: "true" }, d));
    for (let i = 0; i < (first.getDay() + 6) % 7; i++) cells.push(el("span"));
    for (let n = 1; n <= length; n++) {
      const day = `${diaryState.month}-${String(n).padStart(2, "0")}`;
      const made = log.filter(x => x.cooked_on === day);
      const meals = plan.filter(p => p.planned_on === day).length;
      const image = made.map(x => x.photo || recipes.find(r => r.id === x.recipe_id)?.image).find(Boolean);
      const cell = btn(String(n), () => { diaryState.day = day; draw(); },
        "day" + (made.length ? " has" : meals ? " meal" : "") + (day === now ? " today" : "") + (day === diaryState.day ? " on" : ""));
      if (image) { cell.classList.add("photo"); cell.style.backgroundImage = `url("${image.replace(/"/g, "%22")}")`; }
      cell.ariaLabel = niceDate(day) + (made.length ? `, ${made.length} made` : "") + (meals ? `, ${meals} planned` : "");
      cell.ariaPressed = String(day === diaryState.day);
      cells.push(el("span", { className: "cell" }, cell));
    }
    const entries = log.filter(x => x.cooked_on === diaryState.day);
    const meals = plan.filter(p => p.planned_on === diaryState.day);
    const d = new Date(diaryState.day + "T12:00");
    box.replaceChildren(
      el("div", null,
        el("div", { className: "calhead" }, previous, el("strong", {}, first.toLocaleDateString("en-GB", { month: "long", year: "numeric" })), next),
        el("div", { className: "cal" }, ...cells),
        el("p", { className: "key" }, el("span", { className: "dot" }), "Made", el("span", { className: "dot ring" }), "Planned", el("span", { className: "dot today" }), "Today",
          diaryState.day !== now && btn("Go to today", () => { diaryState.day = now; diaryState.month = now.slice(0, 7); draw(); }, "link"))),
      el("section", { className: "daypanel" },
        el("header", {}, el("h3", {}, diaryState.day === now ? "Today" : d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })),
          el("div", { className: "row" },
            diaryState.day <= now && el("button", { type: "button", className: "primary pill", onclick: () => pickRecipe(diaryState.day) }, ic("plus"), "Made"),
            diaryState.day >= now && el("button", { type: "button", className: "pill", onclick: () => pickRecipe(diaryState.day, true) }, ic("calendar"), "Plan"))),
        !entries.length && !meals.length && el("p", { className: "hint" }, diaryState.day > now ? "Nothing planned yet." : "Nothing here yet."),
        ...meals.map(planRow), ...entries.map(x => entryRow(x, false))));
  };
  draw();
  return box;
}

// diary entries in groups: This week, then one group per month
function diaryGroups() {
  const weekAgo = addDays(-6), groups = new Map();
  for (const x of log) {
    const name = x.cooked_on >= weekAgo ? "This week" : (() => {
      const d = new Date(x.cooked_on + "T12:00"), month = d.toLocaleDateString("en-GB", { month: "long" });
      if (x.cooked_on.slice(0, 7) === today().slice(0, 7)) return `Earlier in ${month}`;
      return x.cooked_on.slice(0, 4) === today().slice(0, 4) ? month : `${month} ${d.getFullYear()}`;
    })();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(x);
  }
  return [...groups].map(([name, items]) => listGroup(name, ...items.map(x => entryRow(x))));
}

function diary() {
  const tab = (mode, text) => el("button", { type: "button", className: diaryState.mode === mode ? "on" : "", ariaPressed: String(diaryState.mode === mode),
    onclick: () => { diaryState.mode = mode; diary(); } }, text);
  page("diary", el("div", { className: "listhead" }, el("h1", {}, "Diary"),
      log.length > 0 && btn("✨ Year in food", () => wrapped(), "link plainlink")),
    el("div", { className: "seg" }, tab("list", "List"), tab("calendar", "Calendar")),
    ...(diaryState.mode === "calendar" ? [calendar()] : [
      comingUp(),
      !log.length && el("p", { className: "hint" }, "Nothing yet. Open a recipe and tap “I made this”."),
      ...diaryGroups(),
      el("button", { type: "button", className: "fab primary", onclick: () => pickRecipe(today()) }, ic("plus"), "I made something")]));
  listScreen = diary;
}

const shareLink = r => `${location.origin}${location.pathname}?r=${r.share_id}`;
function shareMenu(r) {
  const setShare = async id => {
    ok(await db.from("recipes").update({ share_id: id }).eq("id", r.id));
    r.share_id = id; d.close(); shareMenu(r);
  };
  // sending is its own tap, because iPhones only open the share sheet straight from a tap
  const send = async () => {
    try {
      if (navigator.share) await navigator.share({ title: r.title, url: shareLink(r) });
      else { await navigator.clipboard.writeText(shareLink(r)); d.close(); say("Link copied"); }
    } catch (e) { if (e.name !== "AbortError") { d.close(); say("Couldn't share that"); } }
  };
  const d = modal(el("h2", {}, "Share recipe"),
    el("p", {}, r.share_id ? "Anyone with this link can see the recipe (not your notes or diary)."
      : "Create a link that opens this recipe without signing in. Your notes and diary stay private."),
    r.share_id && el("input", { readOnly: true, value: shareLink(r), ariaLabel: "Share link", onfocus: e => e.target.select() }),
    el("div", { className: "row" },
      r.share_id ? btn("Send link", send, "primary") : btn("Create link", () => setShare(crypto.randomUUID()), "primary"),
      btn("Send as text", () => share(r)),
      r.share_id && btn("Stop sharing", () => setShare(null)),
      btn("Close", () => d.close())));
}

const SHARED = ["title", "image", "source_url", "servings", "prep_time", "cook_time", "total_time", "ingredients", "steps"];
// puts a copy in the signed-in person's recipes, unless they already have it
async function saveCopy(shared) {
  const same = recipes.find(x => x.title === shared.title && x.ingredients === shared.ingredients);
  if (same) return same;
  const row = Object.fromEntries(SHARED.map(k => [k, shared[k] || ""]));
  const saved = ok(await db.from("recipes").insert(row).select().single());
  await load();
  return saved;
}

async function sharedView(id) {
  const { data, error } = await db.rpc("shared_recipe", { link: id });
  const r = data?.[0];
  page("login");
  document.body.classList.remove("login");
  if (error || !r) return app.replaceChildren(el("h2", {}, "This recipe isn't available"), el("p", {}, "The link may have been turned off."));
  document.title = r.title;
  const { data: auth } = await db.auth.getSession();
  if (auth.session) await load();
  const leave = () => { history.replaceState(null, "", location.pathname); document.title = "My Recipes"; };
  const save = auth.session
    ? el("div", { className: "row" }, btn("Save to my recipes", async e => {
        e.target.disabled = true;
        try { const saved = await saveCopy(r); leave(); say("In your recipes"); view(saved); }
        catch { e.target.disabled = false; }
      }, "primary"), btn("My recipes", () => { leave(); home(); }))
    : el("div", { className: "row" }, btn("Sign in to save this", login, "primary"));
  const facts = [["Prep", r.prep_time], ["Cook", r.cook_time], ["Total", r.total_time], ["Serves", r.servings]].filter(f => f[1]);
  app.replaceChildren(...[el("h1", {}, r.title), save, r.image && picture(r, "hero"),
    el("div", { className: "facts" }, ...facts.map(([k, v]) => el("div", {}, el("small", {}, k), v))),
    ...recipeColumns(r),
    /^https?:\/\//i.test(r.source_url || "") && el("p", {}, el("a", { href: r.source_url, target: "_blank", rel: "noopener" }, "Original page"))
  ].filter(Boolean));
}

// year in food
function wrapped(year) {
  const years = [...new Set(log.map(x => x.cooked_on.slice(0, 4)))].sort().reverse();
  year ||= years[0];
  const entries = log.filter(x => x.cooked_on.startsWith(year)); // newest first
  // one item per dish: how often you made it, your best rating and the latest picture
  const dishes = new Map();
  for (const x of entries) {
    const recipe = recipes.find(r => r.id === x.recipe_id);
    const d = dishes.get(x.title) || { title: x.title, times: 0, rating: 0 };
    d.times++; d.rating = Math.max(d.rating, x.rating || 0);
    d.recipe ||= recipe; d.image ||= x.photo || recipe?.image;
    dishes.set(x.title, d);
  }
  const all = [...dishes.values()], most = [...all].sort((a, b) => b.times - a.times);
  const top = most[0].times > 1 ? most[0] : null; // no go-to until something's been made twice
  const runnersUp = most.slice(1, 4).filter(d => d.times > 1);
  const rated = all.filter(d => d.rating).sort((a, b) => b.rating - a.rating).slice(0, 3);
  const pictured = all.filter(d => d.image);
  const saved = recipes.filter(r => new Date(r.created_at).getFullYear() === +year).length;
  // opens the recipe when there still is one
  const open = (d, cls, ...kids) => d.recipe ? el("button", { type: "button", className: cls, onclick: () => view(d.recipe) }, ...kids) : el("div", { className: cls }, ...kids);
  const row = (d, detail) => open(d, "listrow dishrow", thumb(d.image), el("span", { className: "rowtext" }, el("span", {}, d.title), detail), d.recipe && ic("right"));

  const counts = Array.from({ length: 12 }, (_, m) => entries.filter(x => +x.cooked_on.slice(5, 7) === m + 1).length);
  const max = Math.max(...counts), busiest = counts.filter(n => n === max).length === 1 ? counts.indexOf(max) : -1; // -1 when months tie
  const monthName = (m, month = "long") => new Date(2000, m, 1).toLocaleDateString("en-GB", { month });
  const bars = counts.map((n, m) => {
    const label = `${monthName(m)}: ${plural(n, "meal")}`;
    const b = el("button", { type: "button", className: "month" + (m === busiest ? " top" : ""), ariaLabel: label, title: label, disabled: !n,
      onclick: () => { const day = entries.find(x => +x.cooked_on.slice(5, 7) === m + 1).cooked_on; diaryState.mode = "calendar"; diaryState.day = day; diaryState.month = day.slice(0, 7); diary(); } },
      el("span", { className: "bar" }, m === busiest && el("b", {}, n), el("i", { style: `height:${n / max * 100}%` })), el("small", {}, monthName(m, "narrow")));
    return b;
  });

  page("diary", el("button", { type: "button", className: "backlink", onclick: diary }, ic("back"), "Diary"),
    el("h1", {}, "Your year in food"),
    years.length > 1 && el("div", { className: "chips" }, ...years.map(y => btn(y, () => wrapped(y), "chip" + (y === year ? " on" : "")))),
    el("div", { className: "year" },
      el("section", { className: "yearhero" }, el("span", { className: "yearpill" }, `✨ ${year}`),
        el("strong", {}, entries.length), el("p", {}, entries.length === 1 ? "meal cooked" : "meals cooked"),
        el("div", {}, el("span", {}, el("b", {}, all.length), all.length === 1 ? " dish" : " different dishes"), el("span", {}, el("b", {}, saved), saved === 1 ? " recipe saved" : " recipes saved"))),
      top && el("section", { className: "yearcard" },
        open(top, "goto", el("span", { className: "winpic" }, top.image ? picture(top, "hero") : el("span", { className: "hero blank" }, "🍽"), el("span", { className: "badge" }, "🏆 Your go-to")),
          el("span", { className: "gototext" }, el("strong", {}, top.title), el("small", {}, `Made ${top.times} times`))),
        ...runnersUp.map(d => row(d, el("small", {}, `Made ${d.times} times`)))),
      el("div", { className: "yearcol" }, el("section", { className: "yearcard pad" }, el("h3", {}, busiest < 0 ? "Your cooking by month" : `${monthName(busiest)} was your busiest month`), el("div", { className: "months" }, ...bars)),
      rated.length > 0 && listGroup("Top rated", ...rated.map(d => row(d, el("small", { className: "stars", ariaLabel: `${d.rating} out of 5` }, stars(d.rating)))))),
      pictured.length > 0 && el("section", { className: "listgroup yearpics" }, el("h3", {}, "Everything you made"),
        el("div", {}, ...pictured.map(d => Object.assign(open(d, "", el("img", { src: d.image, alt: "", loading: "lazy", referrerPolicy: "no-referrer" })), { title: d.title, ariaLabel: d.title }))))));
  listScreen = () => wrapped(year); // so Back on a recipe returns here
}

const lines = t => (t || "").split("\n").map(x => x.trim()).filter(Boolean);
// "1. Boil the pasta" -> "Boil the pasta", since the list numbers the steps itself
const stepLines = t => lines(t).map(s => s.replace(/^(?:step\s*)?\d+\s*(?:[.)]|:)(?!\d)\s*/i, "")).filter(Boolean);
const tickList = (tag, items) => el(tag, {}, ...items.map(x => el("li", { onclick: e => e.currentTarget.classList.toggle("done") }, x)));

// ---- serving scaler: changes the number at the start of each ingredient line
const FRACTIONS = { "¼": .25, "½": .5, "¾": .75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": .125 };
const NUM = "(?:\\d+\\s+\\d+/\\d+|\\d+\\s*[¼½¾⅓⅔⅛]|\\d+/\\d+|\\d*\\.\\d+|\\d+|[¼½¾⅓⅔⅛])";
// leaves alone sizes and names such as "2cm ginger", "70% chocolate", "5-spice", "1,000g"
const QUANTITY = new RegExp(`^(${NUM})(?:(\\s*(?:-|–|to)\\s*)(${NUM}))?(?![\\d/%]|[.,]\\d|-[a-z]|\\s*(?:cm|mm|inch|")(?![a-z]))`, "i");
const toNumber = t => t.match(/\d+\/\d+|\d*\.\d+|\d+|[¼½¾⅓⅔⅛]/g).reduce((sum, p) =>
  sum + (FRACTIONS[p] ?? (p.includes("/") ? p.split("/")[0] / p.split("/")[1] : +p)), 0);
function tidyNumber(n) {
  if (n >= 10) return String(Math.round(n * 2) / 2);
  const whole = Math.floor(n + .02), rest = n - whole;
  if (Math.abs(rest) < .02) return String(whole);
  const f = Object.keys(FRACTIONS).find(k => Math.abs(FRACTIONS[k] - rest) < .02);
  return f ? (whole || "") + f : String(+n.toFixed(2));
}
function scaleLine(line, factor) {
  if (factor === 1 || !QUANTITY.test(line)) return line;
  return line.replace(QUANTITY, (all, a, dash, b) => tidyNumber(toNumber(a) * factor) + (b ? dash + tidyNumber(toNumber(b) * factor) : ""))
    // prices typed as (95p) or (1.36) scale with the amount
    .replace(/\((£?)(\d+p|\d+\.\d\d)\)/g, (all, pound, price) => {
      const pence = Math.round((price.endsWith("p") ? parseInt(price) : price * 100) * factor);
      return `(${pound}${pence < 100 && !pound ? pence + "p" : (pence / 100).toFixed(2)})`;
    });
}

// ---- UK units: changes only what's shown, never the saved recipe
// grams in one US cup; liquids and anything not listed become ml. First match wins.
const CUPS = [[/chocolate (chips|chunks)/, 170], [/(peanut|almond|cashew) butter/, 250], [/cream cheese|sour cream|yog(h)?urt|cr[eè]me fra/, 235],
  [/milk|water|stock|broth|\boil\b|juice|wine|cream|vinegar|sauce|syrup|honey|passata|pur[eé]e/, 0],
  [/icing sugar|powdered sugar|confectioner/, 120], [/brown sugar|muscovado/, 210], [/sugar(?! snap)/, 200],
  [/almond flour|ground almond/, 95], [/corn ?flour|starch|tapioca/, 130], [/flour/, 125], [/\bbutter\b|margarine/, 225],
  [/\boats?\b|oatmeal/, 90], [/cocoa|cacao/, 85], [/panko/, 60], [/breadcrumb/, 100], [/parmesan/, 90],
  [/cheese|cheddar|mozzarella/, 110], [/cooked (\w+ )?rice/, 160], [/\brice\b/, 190], [/berr(y|ies)/, 150], [/lentil/, 190], [/quinoa/, 170], [/\bpeas\b/, 145],
  [/coconut/, 85], [/chicken(?! (stock|broth))/, 140], [/almonds/, 140], [/walnut|pecan|\bnuts\b|cashew|hazelnut|peanut/, 120], [/raisin|sultana|currant/, 150]];
const metric = (n, unit) => {
  n = n < 30 ? Math.round(n) : n < 250 ? Math.round(n / 5) * 5 : Math.round(n / 10) * 10;
  return n >= 1000 ? `${+(n / 1000).toFixed(2)}${unit === "g" ? "kg" : " litres"}` : n + unit;
};
const amounts = (words, flags = "gi") => new RegExp(`(?<![\\d/.,])(${NUM})(?:(\\s*(?:-|–|to)\\s*)(${NUM}))?\\s*(?:${words})(?![a-z])`, flags);
const CUP = amounts("(?:(?:heaped|heaping|packed|level|rounded|scant)\\s+)?cups?\\b(?!\\s*-?\\s*(?:cake|muffin|tin|pan\\b))");
const FLOZ = amounts("fl\\.?\\s*oz\\.?|fluid ounces?"), OZ = amounts("oz\\b\\.?|ounces?"), LB = amounts("lbs?\\b\\.?|pounds?");
const STICK = amounts("sticks?(?:\\s*\\([^)]*\\))?(?=\\s+(?:of\\s+)?(?:(?:un)?salted\\s+)?butter)");
const LB_OZ = new RegExp(`(?<![\\d/.,])(${NUM})\\s*(?:lbs?\\b\\.?|pounds?)\\s*(?:and\\s+)?(${NUM})\\s*(?:oz\\b\\.?|ounces?)`, "gi");
const DEGREES = /(?<![\d.])(\d{2,3})(?:\s*(?:°|º|degrees?)\s*(?:F\b|Fahrenheit)|\s*(?:F\b|Fahrenheit)|\s*(?:°|º|degrees?)(?!\s*[CF]\b)(?![a-z]))/gi;
function toUK(line) {
  // "2-1/2" and "1 and 2/3" are one number, not a range
  let out = line.replace(/(\d)(?:-| and )(?=(?:[1-9]\/[2-9]|[¼½¾⅓⅔⅛])(?!\d))/g, "$1 ").replace(DEGREES, (all, t) => {
    const f = +t, saysF = /f/i.test(all);
    // a bare "180 degrees" is already Celsius; lines that give both are left alone
    if ((!saysF && f < 300) || /\d\s*(?:°|º|degrees?)?\s*C\b/.test(line)) return all;
    if (f < 250) return `${Math.round((f - 32) * 5 / 9)}°C`;
    const gas = Math.round((f - 250) / 25);
    return `${Math.round((f - 32) * 5 / 90) * 10}°C` + (gas >= 1 && gas <= 9 ? ` (gas ${gas})` : "");
  });
  if (/\d\s*(?:g|kg|ml|l|grams?|litres?)\b/i.test(line)) return /°C/.test(out) && !/°C/.test(line) ? out : line; // already has a metric amount
  const convert = (re, per, unit) => out = out.replace(re, (all, a, dash, b, at, whole) => {
    let size = per, u = unit;
    if (!size) {
      const rest = whole.slice(at + all.length).split(/[,;.(]/)[0].toLowerCase();
      size = CUPS.find(([word]) => word.test(rest))?.[1];
      u = size ? "g" : "ml"; size ||= 240;
    }
    const low = metric(toNumber(a) * size, u);
    return b ? low.replace(/[a-z ]+$/, "") + dash + metric(toNumber(b) * size, u) : low;
  });
  out = out.replace(LB_OZ, (all, lb, oz) => metric(toNumber(lb) * 453.6 + toNumber(oz) * 28.35, "g"));
  convert(STICK, 113, "g"); convert(CUP, 0); convert(FLOZ, 29.6, "ml"); convert(OZ, 28.35, "g"); convert(LB, 453.6, "g");
  return out === line.replace(/(\d)(?:-| and )(?=(?:[1-9]\/[2-9]|[¼½¾⅓⅔⅛])(?!\d))/g, "$1 ") ? line : out;
}
const unitChoice = {
  get uk() { try { return localStorage.getItem("ukUnits") === "1"; } catch { return this.now; } },
  set uk(on) { this.now = on; try { localStorage.setItem("ukUnits", on ? "1" : ""); } catch {} }
};
const shown = line => unitChoice.uk ? toUK(line) : line;

// ingredients and method side by side, with the units switch above when it would change something
function recipeColumns(r) {
  const ingredients = ingredientsSection(r), method = tickList("ol", stepLines(r.steps));
  method.className = "steps";
  const redraw = () => {
    ingredients.draw();
    stepLines(r.steps).forEach((x, i) => method.children[i].textContent = shown(x));
  };
  const box = el("input", { type: "checkbox", checked: unitChoice.uk, onchange: () => { unitChoice.uk = box.checked; redraw(); } });
  const differs = [...lines(r.ingredients), ...lines(r.steps)].some(x => toUK(x) !== x);
  redraw();
  return [differs && el("label", { className: "check" }, box, "UK units (g, ml, °C)"),
    el("div", { className: "columns" }, ingredients, el("section", { className: "box" }, el("h3", {}, "Method"), method))];
}

function ingredientsSection(r) {
  const base = parseInt(/\d+/.exec(r.servings || "")?.[0]) || 0;
  let serves = base, factor = 1;
  const done = new Set(), list = el("ul", { className: "ings" }), controls = el("div", { className: "scaler" });
  const note = el("small", {}, "Amounts at the start of a line are scaled. Check the method, tin sizes and timings yourself.");
  const draw = () => {
    factor = base ? serves / base : factor;
    list.replaceChildren(...lines(r.ingredients).map((x, i) => el("li", { className: done.has(i) ? "done" : "",
      onclick: e => { e.currentTarget.classList.toggle("done") ? done.add(i) : done.delete(i); } }, shown(scaleLine(x, factor)))));
    note.hidden = factor === 1;
    if (base) {
      const less = btn("−", () => { serves--; draw(); }), more = btn("+", () => { serves++; draw(); });
      less.ariaLabel = "Fewer servings"; more.ariaLabel = "More servings"; less.disabled = serves <= 1;
      controls.replaceChildren(el("div", { className: "stepper" }, less, el("span", {}, "Serves ", el("strong", {}, serves)), more),
        ...(serves === base ? [] : [btn("Reset", () => { serves = base; draw(); }, "reset")]));
    } else {
      controls.replaceChildren(el("span", {}, "Scale"), ...[[.5, "½×"], [1, "1×"], [2, "2×"], [3, "3×"]]
        .map(([f, text]) => btn(text, () => { factor = f; draw(); }, "chip" + (factor === f ? " on" : ""))));
    }
  };
  draw();
  cookLink = { factor: () => factor, done, redraw: draw }; // cooking mode uses the same scale and ticks
  // copies the ingredients you still need; pasting a list into Reminders makes one reminder per line
  const toReminders = btn("Send to Reminders", async () => {
    const need = lines(r.ingredients).map((x, i) => [x, i]).filter(([x, i]) => !done.has(i) && !/:$/.test(x))
      .map(([x]) => shown(scaleLine(x, factor)).replace(/\s*\(£?(?:\d+p|\d+\.\d\d)\)/g, "").trim());
    if (!need.length) return say("Everything's ticked off, so there's nothing to send.");
    const text = need.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      say(`Copied ${need.length} ingredient${need.length === 1 ? "" : "s"}. Open Reminders, go into a list, tap a new line and paste. Each one becomes its own reminder.`, 12000);
    } catch {
      if (navigator.share) navigator.share({ title: r.title, text }).catch(() => {});
      else say("Couldn't copy the list on this device.");
    }
  }, "toreminders");
  toReminders.prepend(ic("list"));
  return Object.assign(el("section", { className: "box" }, el("div", { className: "boxhead" }, el("h3", {}, "Ingredients"), controls), note, list,
    ...(lines(r.ingredients).length ? [el("div", { className: "boxfoot" }, el("small", {}, "Tick what you have, and only the rest is sent"), toReminders)] : [])), { draw });
}

// ---- nutrition, per serving
const NUTRIENTS = [["calories", "Calories"], ["protein", "Protein"], ["carbs", "Carbs"], ["fat", "Fat"], ["fibre", "Fibre"], ["iron", "Iron"]];
function nutritionBox(r) {
  const known = NUTRIENTS.filter(([k]) => r.nutrition?.[k]);
  return known.length > 0 && el("details", {}, el("summary", {}, "Nutrition per serving"),
    el("div", { className: "facts" }, ...known.map(([k, name]) => el("div", {}, el("small", {}, name), r.nutrition[k]))));
}

// ---- cooking mode: one step at a time, with timers
let cookLink = null;
const ICON = {
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l12 8-12 8z"/></svg>',
  timer: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/></svg>',
  done: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  sort: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/></svg>',
  filter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16l-6 7.5V19l-4 1.5v-8z"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v6h14v-6"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  people: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  paste: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3.5h6v2.5H9zM8.5 11h7M8.5 15h7"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13.5" r="3.5"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>',
};
// a small icon inside a button or line of text; "solid" fills it instead of outlining it
const ic = (name, solid) => el("span", { className: "ic" + (solid ? " solid" : ""), innerHTML: ICON[name] });
const iconBtn = (icon, label, onclick, cls = "round") =>
  Object.assign(el("button", { type: "button", className: cls + " icon", onclick, innerHTML: ICON[icon] }), { ariaLabel: label });

// times written in a step: "10 minutes", "35-40 mins" (uses 35), "1 hour 30 mins", "half an hour"
const DURATION = new RegExp(`(?<![\\w.,/])(half an?|an?|one|${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?[\\s-]*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b(?:,?\\s*(?:and\\s*)?(${NUM})\\s*(minutes?|mins?|seconds?|secs?)\\b)?`, "gi");
function timesIn(text) {
  const found = [];
  for (const [all, n, , unit, extra, extraUnit] of text.matchAll(DURATION)) {
    const word = n.toLowerCase(), per = /^h/i.test(unit) ? 3600 : /^m/i.test(unit) ? 60 : 1;
    let secs = (word.startsWith("half") ? .5 : /^(an?|one)$/.test(word) ? 1 : toNumber(n)) * per;
    const extraPer = extraUnit && (/^m/i.test(extraUnit) ? 60 : 1);
    if (extra && extraPer < per) secs += toNumber(extra) * extraPer; // "1 hour 30 mins", "6 minutes 30 seconds"
    secs = Math.round(secs);
    if (secs >= 5 && secs <= 86400 && !found.some(f => f.secs === secs)) found.push({ secs, text: all });
  }
  return found.slice(0, 3);
}
const howLong = s => [Math.floor(s / 3600) && Math.floor(s / 3600) + " hr", Math.floor(s % 3600 / 60) && Math.floor(s % 3600 / 60) + " min", s % 60 && s % 60 + " sec"].filter(Boolean).join(" ");
const clock = s => {
  s = Math.max(0, Math.ceil(s));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), pad = n => String(n).padStart(2, "0");
  return (h ? `${h}:${pad(m)}` : m) + ":" + pad(s % 60);
};
// a short name for a timer: the step's first real word, e.g. "Bake", "Simmer"
const NOT_A_NAME = /^(then|now|meanwhile|while|when|once|after|and|next|finally|in|for|the|to|it|this|you)$/i;
function timerName(step) {
  const word = (step.match(/[a-z]+/gi) || []).slice(0, 4).find(w => !NOT_A_NAME.test(w));
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : "Timer";
}

// which ingredients a step mentions, matched on their name ("225g caster sugar" → "caster sugar", or just "sugar")
const FILLER = /\b(large|small|medium|fresh|freshly|dried|ground|finely|roughly|thinly|chopped|diced|sliced|minced|grated|crushed|softened|melted|beaten|peeled|whole|ripe|cold|warm|unsalted|salted|extra|virgin|heaped|level|of|the|a|an|tbsp|tsp|tablespoons?|teaspoons?|cups?|g|kg|ml|l|oz|lbs?|pinch|handful|bunch|packs?|bags?|x)\b/gi;
const CONTAINER = /^(cloves?|tins?|cans?|slices?|sprigs?|leaves|fillets?|breasts?|thighs?|stalks?|sticks?|bulbs?|heads?|jars?)$/i;
const stem = w => w.toLowerCase().replace(/(oes|ches|shes|sses)$/, m => m.slice(0, -2)).replace(/([^s])s$/, "$1");
function ingredientNames(line) {
  if (/:\s*$/.test(line)) return []; // a heading such as "For the drizzle:"
  const [first, ...rest] = line.replace(QUANTITY, "").replace(/\([^)]*\)/g, " ").split(/[,;]/);
  const name = first.replace(/\d+\S*/g, " ").replace(FILLER, " ");
  const detail = (rest.join(" ").toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !/^(and|into|then|plus|about|room|temperature)$/.test(w));
  return name.split(/\s+(?:and|or|&)\s+|\//i).map(part => {
    const words = part.match(/[a-zà-ÿ]+/gi) || [];
    let head = words.at(-1) || "";
    if (CONTAINER.test(head) && words.length > 1) head = words.at(-2);
    return { phrase: words.join(" ").toLowerCase(), head: stem(head), detail };
  }).filter(n => n.head.length >= 3);
}
function ingredientsUsed(step, names) {
  const text = step.toLowerCase(), all = text.match(/[a-zà-ÿ]+/g) || [];
  const words = new Set(all.map(stem)), starts = new Set(all.map(w => w.slice(0, 4)));
  // "caster sugar" named in full rules out the other sugars
  const byPhrase = names.map(parts => parts.some(p => p.phrase.includes(" ") && text.includes(p.phrase)));
  const claimed = new Set(names.flatMap((parts, i) => byPhrase[i] ? parts.map(p => p.head) : []));
  const byHead = names.map((parts, i) => !byPhrase[i] && parts.some(p => words.has(p.head) && !claimed.has(p.head)));
  // two "lemon" lines: keep the one whose ", zested" or ", juiced" fits the step ("lemon juice")
  const fits = i => names[i].some(p => p.detail.some(w => starts.has(w.slice(0, 4))));
  const keep = (i) => {
    if (!byHead[i]) return byPhrase[i];
    const rivals = names.flatMap((parts, j) => byHead[j] && parts.some(p => names[i].some(q => q.head === p.head)) ? [j] : []);
    return rivals.length < 2 || !rivals.some(fits) || fits(i);
  };
  return names.flatMap((parts, i) => keep(i) ? [i] : []);
}

function cookMode(r) {
  const steps = stepLines(r.steps);
  const ingredients = lines(r.ingredients), names = ingredients.map(ingredientNames);
  const used = steps.map(s => ingredientsUsed(s, names));
  const link = cookLink || { factor: () => 1, done: new Set(), redraw() {} };
  const amount = i => shown(scaleLine(ingredients[i], link.factor()));
  const timers = []; // { name, step, secs, end, left (when paused), row, time }
  let at = 0, lock = null, audio = null;

  const head = el("div", { className: "cookhead" }), bar = el("div", { className: "progress" });
  const timerList = el("div", { className: "timers" }), body = el("div", { className: "stepbody" });
  const footer = el("div", { className: "cooknav" });
  const d = el("dialog", { className: "cook", ariaLabel: `Cooking ${r.title}` }, el("div", {}, head, bar, timerList, body, footer));

  const keepAwake = async () => {
    try { if ("wakeLock" in navigator && !document.hidden) lock = await navigator.wakeLock.request("screen"); } catch {}
  };
  const go = n => { at = Math.max(0, Math.min(steps.length, n)); draw(); };

  // a round tick for an ingredient, shared with the recipe page and the ingredients sheet
  const tickRow = (i, tag) => {
    const box = el("input", { type: "checkbox", checked: link.done.has(i) });
    const label = el("label", { className: "tickrow" + (box.checked ? " done" : "") }, box, el("span", {}, amount(i), tag));
    box.onchange = () => { box.checked ? link.done.add(i) : link.done.delete(i); label.classList.toggle("done", box.checked); };
    return label;
  };

  function draw() {
    const finished = at === steps.length;
    head.replaceChildren(iconBtn("close", "Leave cooking mode", () => leave()),
      el("div", {}, el("small", {}, r.title), el("strong", {}, finished ? "All done" : `Step ${at + 1} of ${steps.length}`)),
      ingredients.length ? iconBtn("list", "Ingredients", ingredientSheet) : el("span", { className: "round" }));
    bar.replaceChildren(...steps.map((s, i) => el("i", { className: i < at || finished || i === at ? "on" : "" })));
    timers.forEach(t => t.label = null);
    if (finished) {
      body.replaceChildren(el("div", { className: "donebox" },
        el("div", { className: "donepic" }, r.image ? el("img", { src: r.image, alt: "", referrerPolicy: "no-referrer" }) : el("span", { className: "noimg" }, "🍽"),
          el("span", { className: "bigtick icon", innerHTML: ICON.done })),
        el("h2", {}, "That's it, enjoy!"),
        el("p", {}, `You finished all ${steps.length} step${steps.length > 1 ? "s" : ""} of ${r.title}.`)));
      const made = el("button", { type: "button", className: "primary big stack",
        onclick: () => { leave(true); logForm({ recipe_id: r.id, title: r.title }, () => view(r)); } },
        el("span", {}, "I made this"), el("small", {}, "Add it to your diary with a photo and stars"));
      footer.className = "cooknav done";
      footer.replaceChildren(made, el("div", { className: "made" },
        el("button", { type: "button", onclick: () => { leave(true); tweaksForm(r, () => view(r)); } }, ic("pencil"), "Add a tweak"),
        el("button", { type: "button", onclick: () => go(at - 1) }, ic("back"), `Back to step ${steps.length}`)));
      return;
    }
    const step = steps[at], times = timesIn(step);
    const uses = used[at];
    body.replaceChildren(el("div", {},
      el("p", { className: "steptext" }, shown(step)),
      ...times.map(t => {
        const running = timers.find(x => x.step === at && x.secs === t.secs);
        const b = el("button", { type: "button", className: "starttimer" + (running ? " running" : ""), disabled: !!running,
          onclick: () => { startTimer(timerName(step), at, t.secs); draw(); } });
        const label = el("span", {}, running ? `${howLong(t.secs)} timer · ${clock(timeLeft(running) / 1000)} left` : `Start ${howLong(t.secs)} timer`);
        if (running) running.label = label;
        b.append(el("span", { className: "icon", innerHTML: ICON.timer }), label);
        return b;
      }),
      uses.length > 0 && el("section", { className: "uses" }, el("h3", { className: "label" }, "For this step"),
        el("div", {}, ...uses.map(i => {
          const others = used.flatMap((u, s) => s !== at && u.includes(i) ? [s + 1] : []);
          return tickRow(i, others.length > 0 && el("em", {}, ` · also in step${others.length > 1 ? "s" : ""} ${others.join(", ")}`));
        }))),
      el("div", { className: "upnext" }, el("strong", {}, "Up next"),
        el("span", {}, at + 1 < steps.length ? shown(steps[at + 1]) : "That's the last step. Next is the finish.")),
      ...(at === 0 ? [el("p", { className: "hint" }, "Swipe or tap to move between steps")] : [])));
    body.scrollTop = 0;
    const backBtn = iconBtn("back", "Back", () => go(at - 1), "squarebtn");
    backBtn.disabled = at === 0;
    footer.className = "cooknav";
    footer.replaceChildren(backBtn,
      el("button", { type: "button", className: "primary", onclick: () => go(at + 1) }, at + 1 < steps.length ? "Next step" : "Finish", ic("right")));
  }

  // ---- timers
  function startTimer(name, step, secs) {
    try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {} // must start from a tap on iPhone
    const t = { name, step, secs, end: Date.now() + secs * 1000, left: 0 };
    t.time = el("strong", {}, clock(secs));
    const pause = iconBtn("pause", `Pause ${name} timer`, () => {
      if (t.left) { t.end = Date.now() + t.left; t.left = 0; } else t.left = t.end - Date.now();
      pause.innerHTML = ICON[t.left ? "play" : "pause"];
      pause.ariaLabel = `${t.left ? "Resume" : "Pause"} ${name} timer`;
      t.row.classList.toggle("paused", !!t.left);
    });
    t.fill = el("i");
    t.row = el("div", { className: "timer" },
      el("div", { className: "timerrow" },
        el("span", { className: "icon tic", innerHTML: ICON.timer }),
        el("button", { type: "button", className: "jump", onclick: () => go(step), ariaLabel: `Go to step ${step + 1}` },
          el("small", {}, `Step ${step + 1} · ${name}`), t.time),
        pause, iconBtn("close", `Cancel ${name} timer`, () => { stopTimer(t); draw(); })),
      el("div", { className: "timerfill" }, t.fill));
    timers.push(t);
    timerList.append(t.row);
  }
  function stopTimer(t) {
    timers.splice(timers.indexOf(t), 1);
    t.row.remove();
  }
  function beep() {
    try {
      navigator.vibrate?.([300, 150, 300]);
      [0, .25, .5].forEach(start => {
        const o = audio.createOscillator(), g = audio.createGain(), now = audio.currentTime + start;
        o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(.001, now); g.gain.exponentialRampToValueAtTime(.4, now + .02); g.gain.exponentialRampToValueAtTime(.001, now + .2);
        o.start(now); o.stop(now + .22);
      });
    } catch {}
  }
  function finished(t) {
    stopTimer(t);
    draw();
    beep();
    const ringing = setInterval(beep, 2000);
    const again = secs => { a.close(); startTimer(t.name, t.step, secs); draw(); };
    const a = modal(el("span", { className: "bell icon", innerHTML: ICON.bell }),
      el("h2", {}, `${t.name} is done`), el("p", { className: "clamp" }, `Step ${t.step + 1}: ${shown(steps[t.step])}`),
      el("div", { className: "ringbtns" }, btn("OK", () => a.close(), "primary"),
        el("div", { className: "row" }, btn("+1 min", () => again(60)), btn("+5 min", () => again(300)))),
      el("small", { className: "hint" }, "Turn off silent mode to hear the chime."));
    a.classList.add("ring");
    a.addEventListener("close", () => clearInterval(ringing));
  }
  const timeLeft = t => t.left || t.end - Date.now();
  const ticker = setInterval(() => {
    for (const t of [...timers]) {
      const left = timeLeft(t);
      if (left <= 0) { finished(t); continue; }
      t.time.textContent = clock(left / 1000);
      t.fill.style.width = `${Math.min(100, 100 - left / (t.secs * 10))}%`;
      if (t.label) t.label.textContent = `${howLong(t.secs)} timer · ${clock(left / 1000)} left`;
    }
  }, 500);

  function ingredientSheet() {
    const count = el("span", { className: "count" });
    const real = ingredients.flatMap((line, i) => /:\s*$/.test(line) ? [] : [i]);
    const update = () => count.textContent = `${real.filter(i => link.done.has(i)).length} of ${real.length} ready`;
    const here = at < steps.length ? used[at] : [];
    const list = el("div", { className: "ticks", onchange: update }, ...ingredients.map((line, i) =>
      /:\s*$/.test(line) ? el("h3", {}, line.replace(/:\s*$/, ""))
        : tickRow(i, here.includes(i) && el("b", { className: "thisstep" }, "This step"))));
    update();
    const s = modal(el("div", { className: "sheethead" }, el("h2", {}, "Ingredients"), count),
      el("p", { className: "hint" }, "Same amounts as the recipe page. Tick things off as you get them out."),
      list,
      btn(at < steps.length ? `Back to step ${at + 1}` : "Done", () => s.close(), "dark big"));
    s.classList.add("sheet", "ingsheet");
  }

  function leave(sure) {
    if (!sure && timers.length && !confirm("Leave cooking mode? Your timers will stop.")) return;
    clearInterval(ticker);
    lock?.release(); lock = null;
    document.removeEventListener("visibilitychange", onShow);
    document.removeEventListener("keydown", onKey);
    audio?.close?.();
    link.redraw();
    d.remove();
  }
  const onShow = () => { if (!document.hidden) keepAwake(); }; // iPhone lets go of the screen lock when you switch away
  document.addEventListener("visibilitychange", onShow);
  d.addEventListener("cancel", e => { e.preventDefault(); leave(); }); // Escape key
  const onKey = e => { // arrow keys on a laptop, unless a sheet or alert is open on top
    if (document.querySelector("dialog.sheet, dialog.ring") || e.target.closest?.("input,textarea")) return;
    if (e.key === "ArrowRight") go(at + 1);
    if (e.key === "ArrowLeft") go(at - 1);
  };
  document.addEventListener("keydown", onKey);
  let touch = null;
  body.addEventListener("touchstart", e => { touch = e.touches[0]; }, { passive: true });
  body.addEventListener("touchend", e => {
    const end = e.changedTouches[0], dx = end.clientX - touch?.clientX, dy = end.clientY - touch?.clientY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(at + (dx < 0 ? 1 : -1));
  });

  document.body.append(d);
  d.showModal();
  keepAwake();
  draw();
}

function view(r) {
  r = recipes.find(x => x.id === r.id) || r; // the latest copy, so changes made after a reload stick
  if (listScreen) back = { render: listScreen, y: scrollY };
  const round = (icon, label, onclick, solid) => {
    const b = el("button", { type: "button", className: "over", ariaLabel: label, onclick }, ic(icon, solid));
    return b;
  };
  const heart = round("heart", r.favourite ? "Remove from favourites" : "Add to favourites", async () => {
    await toggleFavourite(r);
    heart.replaceChildren(ic("heart", r.favourite)); heart.classList.toggle("fav", r.favourite);
    heart.ariaLabel = r.favourite ? "Remove from favourites" : "Add to favourites";
  }, r.favourite);
  heart.classList.toggle("fav", !!r.favourite);
  const more = round("more", "More: edit or delete", () => menu(more, "", [
    ["Edit recipe", () => edit(r)],
    ["Delete recipe", async () => {
      if (!confirm("Delete this recipe?")) return;
      ok(await db.from("recipes").delete().eq("id", r.id));
      await load(); goBack(); dropPhoto(r.image);
    }, "danger"]]), true);
  const bar = el("div", { className: "overbar" }, round("back", "Back", goBack),
    el("div", { className: "overgroup" }, heart, round("share", "Share", () => shareMenu(r)), more));
  const awake = el("input", { type: "checkbox", onchange: async () => {
    try {
      if (awake.checked) wakeLock = await navigator.wakeLock.request("screen");
      else await wakeLock?.release();
    } catch { awake.checked = false; say("Your phone wouldn't keep the screen on"); }
  } });
  const cats = categories.filter(c => r.category_ids.includes(c.id));
  const made = log.filter(x => x.recipe_id === r.id); // newest first
  const madeToday = made.find(x => x.cooked_on === today());
  const planned = plan.find(p => p.recipe_id === r.id && p.planned_on >= today());
  const hasSteps = lines(r.steps).length > 0;
  const time = cardTime(r), parts = [r.prep_time && `${r.prep_time} prep`, r.cook_time && `${r.cook_time} cook`].filter(Boolean);
  const serves = r.servings ? (/^\d/.test(r.servings) ? `Serves ${r.servings}` : r.servings) : "";
  const cook = () => cookMode(r);
  const action = (icon, text, onclick, cls = "") => el("button", { type: "button", className: cls, onclick }, ic(icon), text);
  const title = el("h1", { className: "title" }, r.title);
  const mini = el("div", { className: "minibar", ariaHidden: "true" }, el("button", { type: "button", className: "over", tabIndex: -1, onclick: goBack }, ic("back")),
    el("strong", {}, r.title), hasSteps && el("button", { type: "button", className: "primary", tabIndex: -1, onclick: cook }, ic("play", true), "Cook"));
  page("home",
    el("div", { className: "herowrap" + (r.image ? "" : " noimg") }, r.image && picture(r, "hero"), bar),
    el("div", { className: "recipebody" },
      cats.length > 0 && el("div", { className: "pills" }, ...cats.map(c => el("span", {}, c.name))),
      title,
      (time || serves) && el("div", { className: "meta" },
        time && el("span", {}, ic("clock"), el("span", {}, el("strong", {}, time), parts.length ? ` · ${parts.join(", ")}` : "")),
        serves && el("span", {}, ic("people"), serves)),
      hasSteps && el("button", { type: "button", className: "primary cookstart", onclick: cook }, ic("play", true), "Start cooking"),
      el("div", { className: "made" },
        madeToday ? action("done", "Made today", () => logForm(madeToday, () => view(r)), "logged")
          : action("done", "I made this", () => logForm({ recipe_id: r.id, title: r.title }, () => view(r))),
        action("calendar", "Plan", () => planForm(r, () => view(r)))),
      el("p", { className: "status" },
        made.length ? `Made ${made.length === 1 ? "once" : made.length + " times"} · last on ${niceDate(made[0].cooked_on)}` : "Not made yet",
        planned ? ` · Planned for ${niceDate(planned.planned_on)}` : "",
        madeToday && el("span", {}, " · ", btn("Add another date", () => logForm({ recipe_id: r.id, title: r.title }, () => view(r)), "link"))),
      r.tweaks ? el("div", { className: "tweaks" }, el("strong", {}, "My tweaks"), el("p", { className: "pre" }, r.tweaks), btn("Edit tweaks", () => tweaksForm(r, () => view(r))))
        : action("pencil", "Add a tweak for next time", () => tweaksForm(r, () => view(r)), "addtweak"),
      "wakeLock" in navigator && el("label", { className: "check" }, awake, "Keep screen on while cooking"),
      ...recipeColumns(r),
      nutritionBox(r),
      r.notes && el("h3", {}, "Notes"), r.notes && el("p", { className: "pre" }, r.notes),
      /^https?:\/\//i.test(r.source_url || "") && el("p", {}, el("a", { href: r.source_url, target: "_blank", rel: "noopener" }, "Original page"))),
    mini);
  // a slim bar with the name and a Cook button once the title scrolls away (phones only, see style.css)
  titleWatch = new IntersectionObserver(([e]) => mini.classList.toggle("show", !e.isIntersecting && e.boundingClientRect.top < 0));
  titleWatch.observe(title);
}

async function uploadPhoto(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
  const c = el("canvas", { width: img.width * scale, height: img.height * scale });
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise(done => c.toBlob(done, "image/jpeg", 0.82));
  const { data } = await db.auth.getUser();
  const path = `${data.user.id}/${crypto.randomUUID()}.jpg`;
  ok(await db.storage.from("photos").upload(path, blob, { contentType: "image/jpeg" }));
  return db.storage.from("photos").getPublicUrl(path).data.publicUrl;
}

// Deletes a photo you uploaded once nothing uses it. Call it after saving and loading.
// The database also refuses if it's still in use, e.g. by someone who saved a recipe you shared
async function dropPhoto(address) {
  const path = (address || "").split(`${SUPABASE_URL}/storage/v1/object/public/photos/`)[1];
  if (!path || recipes.some(r => r.image === address) || log.some(x => x.photo === address)) return;
  try { ok(await db.storage.from("photos").remove([decodeURIComponent(path)])); }
  catch (e) { console.error(e); say("Saved, but the old photo couldn't be deleted"); }
}

// add a category, or edit one; resolves with the saved row, or null if cancelled
function categoryForm(existing) {
  return new Promise(resolve => {
    let saved = null;
    const problem = el("p", { className: "problem", role: "alert" });
    const name = el("input", { required: true, value: existing?.name || "" });
    const kind = el("select", {}, ...groups().map(g => el("option", { value: g }, g)), el("option", { value: "" }, "+ New group…"));
    kind.value = existing ? group(existing) : "Other";
    const newGroup = el("input", { placeholder: "e.g. Occasions" });
    const newGroupLabel = el("label", { hidden: true }, "New group name", newGroup);
    kind.onchange = () => { newGroupLabel.hidden = kind.value !== ""; newGroup.required = kind.value === ""; };
    const d = modal(el("h2", {}, existing ? "Edit category" : "New category"),
      el("form", { onsubmit: async e => {
        e.preventDefault();
        e.stopPropagation();
        let chosenGroup = kind.value || newGroup.value.trim();
        chosenGroup = groups().find(g => g.toLowerCase() === chosenGroup.toLowerCase()) || chosenGroup;
        const row = { name: name.value.trim(), kind: chosenGroup };
        if (!row.name || !row.kind) return;
        const twin = categories.find(c => c.id !== existing?.id && c.name.toLowerCase() === row.name.toLowerCase());
        if (twin) return problem.textContent = `You already have a category called “${twin.name}” (under ${group(twin)}).`;
        const { data, error } = await (existing ? db.from("categories").update(row).eq("id", existing.id) : db.from("categories").insert(row)).select().single();
        if (error) return problem.textContent = friendly(error);
        saved = data;
        d.close();
      } }, el("label", {}, "Name", name), el("label", {}, "Group", kind), newGroupLabel, problem,
        el("div", { className: "row actions" }, btn("Cancel", () => d.close()), el("button", { className: "primary" }, "Save"))));
    d.addEventListener("close", async () => { if (saved) await load(); resolve(saved); });
  });
}

// two scrolling columns for hours and minutes
function timePicker(title, value, done) {
  const ROW = 44, total = minutes(value) === Infinity ? 0 : minutes(value);
  const column = (label, max, start) => {
    const list = el("div", { className: "wheelcol", tabIndex: 0, ariaLabel: label });
    let chosen = start;
    const mark = () => [...list.children].forEach((b, i) => b.classList.toggle("on", i === chosen));
    for (let n = 0; n <= max; n++) list.append(btn(String(n), () => list.scrollTo({ top: n * ROW, behavior: "smooth" })));
    list.onscroll = () => { chosen = Math.min(max, Math.max(0, Math.round(list.scrollTop / ROW))); mark(); };
    return { list, value: () => chosen, show: () => { list.scrollTop = start * ROW; mark(); },
      box: el("div", null, el("small", {}, label), el("div", { className: "wheelwrap" }, list)) };
  };
  const hours = column("Hours", Math.max(48, Math.floor(total / 60)), Math.floor(total / 60));
  const mins = column("Minutes", 59, total % 60);
  const finish = text => { d.close(); done(text); };
  const d = modal(el("h2", {}, title), el("div", { className: "timepick" }, hours.box, mins.box),
    el("div", { className: "row actions" },
      btn("Clear", () => finish(""), "left"), btn("Cancel", () => d.close()),
      btn("Done", () => finish([hours.value() && `${hours.value()} hr`, mins.value() && `${mins.value()} min`].filter(Boolean).join(" ")), "primary")));
  hours.show(); mins.show();
}

// ---- emoji pictures: saved as a tiny drawing in the picture field, so they work everywhere a photo does
const COLOURS = [["Yellow", "#ffe29a", "#ffc46b"], ["Orange", "#ffd0a1", "#ff9a62"], ["Red", "#ffb8a3", "#f2705f"], ["Pink", "#ffd3e0", "#f79ab8"],
  ["Purple", "#e2d2f7", "#b596e3"], ["Blue", "#cfe6fb", "#8cbdec"], ["Green", "#dcf3c0", "#93cd88"], ["Cream", "#f7ecdc", "#e2cba8"]];
const FOODS = ["🍝", "🍛", "🍜", "🍲", "🥗", "🍕", "🌮", "🍔", "🍗", "🐟", "🥞", "🍰", "🍪", "🍞", "🍓", "🍹"];
const emojiPicture = (emoji, [, a, b]) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><rect width="600" height="450" fill="url(#g)"/><text x="300" y="306" font-size="230" text-anchor="middle">${emoji}</text></svg>`);
// the emoji and colour back out of a saved picture, or null if it's a photo
function readEmojiPicture(image) {
  if (!image?.startsWith("data:image/svg+xml,")) return null;
  const [, a, emoji] = /stop-color="(#\w+)".*>([^<]+)<\/text>/.exec(decodeURIComponent(image)) || [];
  return emoji ? { emoji, colour: COLOURS.find(c => c[1] === a) || COLOURS[0] } : null;
}
// the last emoji typed, keeping ones made of several parts in one piece
const lastEmoji = text => [...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)]
  .map(x => x.segment).filter(x => /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}/u.test(x)).pop() || "";

function emojiForm(image, use) {
  let { emoji, colour } = readEmojiPicture(image) || { emoji: "🍝", colour: COLOURS[0] };
  const preview = el("img", { className: "emojipreview", alt: "Preview" });
  const foods = el("div", { className: "emojis" }), colours = el("div", { className: "swatches" });
  const hint = el("small", { className: "hint", role: "status" });
  const own = el("input", { placeholder: "Tap here for your emoji keyboard", autocomplete: "off", oninput: () => {
    const found = lastEmoji(own.value);
    hint.textContent = own.value && !found ? "That's not an emoji. Try your emoji keyboard." : "";
    if (found) { own.value = emoji = found; draw(); }
  } });
  const draw = () => {
    preview.src = emojiPicture(emoji, colour);
    foods.replaceChildren(...FOODS.map(x => {
      const b = btn(x, () => { emoji = x; own.value = hint.textContent = ""; draw(); }, x === emoji ? "on" : "");
      b.ariaPressed = String(x === emoji); return b;
    }));
    colours.replaceChildren(...COLOURS.map(c => {
      const b = btn("", () => { colour = c; draw(); }, c === colour ? "on" : "");
      b.style.background = `linear-gradient(135deg, ${c[1]}, ${c[2]})`; b.ariaLabel = c[0]; b.ariaPressed = String(c === colour); return b;
    }));
  };
  draw();
  const d = modal(el("h2", {}, "Use an emoji"), preview, foods, el("label", {}, "Or any other emoji", own), hint,
    el("p", {}, "Background"), colours,
    el("div", { className: "row actions" }, btn("Cancel", () => d.close()), btn("Use this", () => { use(emojiPicture(emoji, colour)); d.close(); }, "primary")));
}

function edit(r) {
  const inputs = {};
  let changed = false; // so a stray tap on Cancel doesn't throw typing away
  const grow = t => { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; };
  const area = (key, props) => {
    const t = inputs[key] = el("textarea", { value: r[key] || "", ...props });
    t.addEventListener("input", () => grow(t));
    return t;
  };
  // a row in the Details card: a name on the left, a box or a time on the right
  const inputRow = (key, label, props = {}) =>
    el("label", { className: "listrow editrow" }, el("span", {}, label), inputs[key] = el("input", { value: r[key] || "", placeholder: "Add", ...props }));
  const timeRow = (key, label) => {
    const input = inputs[key] = el("input", { type: "hidden", value: r[key] || "" });
    const value = el("span", { className: "rowvalue" });
    const show = () => { value.textContent = input.value || "Add"; value.classList.toggle("empty", !input.value); };
    show();
    const row = el("button", { type: "button", className: "listrow editrow", ariaLabel: label,
      onclick: () => timePicker(label, input.value, v => { changed ||= v !== input.value; input.value = v; show(); }) },
      el("span", {}, label), value, ic("right"), input);
    return row;
  };

  // categories as chips you tap on and off, every group open
  const chosen = new Set(r.category_ids || []);
  const chipBox = el("div");
  const drawChips = () => chipBox.replaceChildren(...groups().map(g => {
    const items = categories.filter(c => group(c) === g);
    return items.length ? el("div", { className: "chipgroup" }, el("small", {}, g),
      el("div", {}, ...items.map(c => {
        const on = chosen.has(c.id);
        const b = el("button", { type: "button", className: "chip" + (on ? " on" : ""), ariaPressed: String(on),
          onclick: () => { on ? chosen.delete(c.id) : chosen.add(c.id); changed = true; drawChips(); } },
          on && ic("done"), g === "Cuisines" ? c.name.replace(/\s+cuisine$/i, "") : c.name);
        return b;
      }))) : null;
  }).filter(Boolean), el("button", { type: "button", className: "chip newchip",
    onclick: async () => { const c = await categoryForm(); if (c) { chosen.add(c.id); changed = true; drawChips(); } } }, ic("plus"), "New category"));
  drawChips();

  // the picture: a photo you upload, one it came with, or an emoji drawing
  const file = el("input", { type: "file", accept: "image/*", hidden: true });
  let image = r.image || ""; // keeps the picture an import or earlier save gave it
  const picture = el("div", { className: "editpic" });
  const emojiBtn = label => el("button", { type: "button", className: "picbtn",
    onclick: () => emojiForm(image, x => { image = x; file.value = ""; changed = true; drawPicture(); }) }, "🍝 ", label);
  const photoBtn = label => el("button", { type: "button", className: "picbtn", onclick: () => file.click() }, ic("camera"), label);
  const drawPicture = () => {
    const src = file.files[0] ? URL.createObjectURL(file.files[0]) : image;
    picture.classList.toggle("none", !src);
    picture.replaceChildren(...src
      ? [el("img", { src, alt: "Current picture", referrerPolicy: "no-referrer" }),
        iconBtn("close", "Remove picture", () => { image = file.value = ""; changed = true; drawPicture(); }, "picx"),
        el("div", { className: "picbtns" }, photoBtn("Change photo"), emojiBtn("Emoji"))]
      : [el("div", { className: "picbtns" }, photoBtn("Add a photo"), emojiBtn("Use an emoji"))], file);
  };
  file.onchange = () => { changed = true; drawPicture(); };
  drawPicture();

  const nutrition = Object.fromEntries(NUTRIENTS.map(([k]) => [k, el("input", { value: r.nutrition?.[k] || "", placeholder: "Add" })]));
  const saves = [el("button", { className: "primary pill" }, "Save"), el("button", { className: "primary big" }, "Save recipe")];
  const cancel = () => {
    if (changed && !confirm("Leave without saving your changes?")) return;
    r.id ? view(r) : add();
  };
  const form = el("form", { className: "editform", onsubmit: async e => {
    e.preventDefault();
    saves.forEach(b => b.disabled = true);
    try {
      const row = { category_ids: [...chosen] };
      for (const [k, i] of Object.entries(inputs)) row[k] = i.value.trim();
      const facts = Object.fromEntries(Object.entries(nutrition).map(([k, i]) => [k, i.value.trim()]).filter(([, v]) => v));
      if (Object.keys(facts).length || r.nutrition) row.nutrition = facts;
      row.image = file.files[0] ? await uploadPhoto(file.files[0]) : image;
      const saved = ok(await (r.id ? db.from("recipes").update(row).eq("id", r.id) : db.from("recipes").insert(row)).select().single());
      await load(); say("Saved"); view(saved);
      if (r.id && r.image !== saved.image) dropPhoto(r.image);
    } catch (err) { say(friendly(err)); saves.forEach(b => b.disabled = false); }
  } },
    el("div", { className: "edittop" }, btn("Cancel", cancel, "link"), el("h2", {}, r.id ? "Edit recipe" : "New recipe"), saves[0]),
    picture,
    inputs.title = el("input", { className: "titleinput", value: r.title || "", required: true, placeholder: "Recipe name", ariaLabel: "Title" }),
    listGroup("Details",
      inputRow("servings", "Servings", { inputMode: "text" }),
      timeRow("prep_time", "Prep time"), timeRow("cook_time", "Cook time"), timeRow("total_time", "Total time"),
      inputRow("source_url", "Source link", { type: "url", placeholder: "https://…" })),
    el("section", { className: "listgroup" }, el("h3", {}, "Categories"), el("div", { className: "chipcard" }, chipBox)),
    el("section", { className: "listgroup" }, el("h3", {}, "Ingredients"),
      el("p", { className: "edithint" }, "One per line. End a line with : to make a heading, like “Sauce:”"),
      el("div", { className: "areacard" }, area("ingredients", { ariaLabel: "Ingredients", rows: 6, placeholder: "2 garlic cloves\n1 onion, chopped" }))),
    el("section", { className: "listgroup" }, el("h3", {}, "Method"),
      el("p", { className: "edithint" }, "One step per line. Times like “10 minutes” get a timer button when cooking."),
      el("div", { className: "areacard" }, area("steps", { ariaLabel: "Instructions", rows: 6, placeholder: "Fry the onion for 5 minutes." }))),
    el("section", { className: "listgroup" }, el("h3", {}, "More"),
      el("div", {},
        el("details", { className: "nutrition", open: !!r.nutrition && Object.values(r.nutrition).some(Boolean) },
          el("summary", { className: "listrow" }, el("span", {}, "Nutrition per serving"), el("span", { className: "rowvalue empty" }, "Optional"), ic("right")),
          ...NUTRIENTS.map(([k, name]) => el("label", { className: "listrow editrow" }, el("span", {}, name), nutrition[k]))),
        el("label", { className: "notesrow" }, el("span", {}, "Notes"), area("notes", { rows: 2, placeholder: "Anything to remember…" })))),
    saves[1]);
  form.addEventListener("input", () => changed = true);
  form.addEventListener("change", () => changed = true);
  page(r.id ? "home" : "add", form);
  nav.hidden = true; // Save and Cancel are at the top, so the tab bar would only get in the way
  form.querySelectorAll("textarea").forEach(grow);
}

// splits a pasted recipe into its parts; the result is always checked on the edit screen
function parseText(text) {
  const out = { title: "", ingredients: [], steps: [], notes: [] };
  const heading = [["ingredients", /^(ingredients|you(['’]ll| will)? need)\b/i],
    ["steps", /^(method|instructions|directions|steps|preparation|how to make( it)?)\b/i], ["notes", /^(notes?|tips?)\b/i]];
  const bullet = /^\s*(?:[•●▪▢☐*·]|[-–](?=\s))\s*/, numbered = /^(?:step\s*\d+\s*[:.)-]?|\d+[.)](?=\s))\s*/i;
  let section = "", guessedSteps = false;
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(bullet, "").trim();
    if (!line) continue;
    if (/^step\s*\d+\s*:?$/i.test(line)) continue;
    if (/^(?:#[\p{L}\p{N}_]+[\s,]*)+$/u.test(line)) continue; // hashtags from a social media caption
    const bare = line.replace(/[#*_:]+/g, "").trim();
    const found = bare.length < 40 && heading.find(([, pattern]) => pattern.test(bare));
    if (found) { section = found[0]; continue; }
    if (/^https?:\/\/\S+$/i.test(line)) { out.source_url = line; continue; }
    const serves = /^(?:serves|servings|makes|yield)\s*:?\s*(.{1,30})$/i.exec(line);
    if (serves && /\d/.test(serves[1])) { out.servings = serves[1]; continue; }
    const time = /^(prep|preparation|cook|cooking|total)(?:\s*time)?\s*:?\s*(\d.{0,25})$/i.exec(line);
    if (time && /\d\s*(h|m)/i.test(time[2])) {
      const key = time[1].toLowerCase().startsWith("p") ? "prep_time" : time[1].toLowerCase().startsWith("c") ? "cook_time" : "total_time";
      const total = minutes(time[2]);
      out[key] = /\d\.\d/.test(time[2]) ? time[2]
        : [total >= 60 && `${Math.floor(total / 60)} hr`, total % 60 && `${total % 60} min`].filter(Boolean).join(" ");
      continue;
    }
    if (!out.title && !section) { out.title = bare; continue; }
    let part = section;
    if (!part) { // no headings: short lines are ingredients until the first sentence
      guessedSteps ||= numbered.test(line) || line.length > 80 || (/[.!]$/.test(line) && line.split(" ").length > 5);
      part = guessedSteps ? "steps" : "ingredients";
    }
    if (part !== "notes") line = line.replace(numbered, "");
    out[part].push(line);
  }
  for (const k of ["ingredients", "steps", "notes"]) out[k] = out[k].join("\n");
  return out;
}

// reads the clipboard when tapped; phones may ask you to confirm
function pasteButton(target, tidy = t => t) {
  return "readText" in (navigator.clipboard || {}) && btn("📋 Paste", async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return say("Nothing to paste yet. Copy something first.");
      target.value = tidy(text);
    } catch { say("Couldn't read the clipboard. Press and hold in the box, then tap Paste."); target.focus(); }
  });
}

// a tappable row in a grouped list, like iPhone Settings
function listRow(text, { sub, value, icon, onclick, cls = "", arrow = !!onclick } = {}) {
  const kids = [icon && el("span", { className: "rowicon" }, ic(icon)),
    el("span", { className: "rowtext" }, el("span", {}, text), sub && el("small", {}, sub)),
    value != null && el("span", { className: "rowvalue" }, String(value)), arrow && ic("right")].filter(Boolean);
  return onclick ? el("button", { type: "button", className: "listrow " + cls, onclick }, ...kids)
    : el("div", { className: "listrow " + cls }, ...kids);
}
const listGroup = (title, ...rows) => el("section", { className: "listgroup" }, title && el("h3", {}, title), el("div", {}, ...rows.filter(Boolean)));

function textForm() {
  const text = el("textarea", { rows: 10, required: true, ariaLabel: "Recipe text", placeholder: "Recipe name\n\nIngredients\n…\n\nMethod\n…" });
  const d = modal(el("h2", {}, "Paste recipe text"), el("p", { className: "hint" }, "From a message, your notes or a website that won't import."),
    el("form", { onsubmit: e => {
      e.preventDefault();
      d.close();
      say("Check it's split up correctly, then press Save.");
      edit(parseText(text.value));
    } }, text, el("div", { className: "row actions" }, pasteButton(text), el("button", { className: "primary" }, "Sort it out"))));
  text.focus();
}

function add(prefill) {
  const canPaste = "readText" in (navigator.clipboard || {});
  const url = el("input", { type: "url", placeholder: "or type it here: https://…", ariaLabel: "Recipe link", enterKeyHint: "go" });
  const go = el("button", { className: "primary big" });
  const label = () => go.replaceChildren(ic(url.value.trim() || !canPaste ? "link" : "paste"), url.value.trim() || !canPaste ? "Import" : "Paste link and import");
  url.oninput = label; label();
  const form = el("form", { noValidate: true, onsubmit: async e => {
    e.preventDefault();
    if (!url.value.trim() && canPaste) {
      try {
        const text = (await navigator.clipboard.readText()).trim();
        const link = /https?:\/\/\S+/.exec(text)?.[0];
        if (!link) return say(text ? "That isn't a link. Copy the recipe's link first." : "Nothing to paste yet. Copy the recipe's link first.");
        url.value = link; label();
      } catch { say("Couldn't read the clipboard. Press and hold in the box, then tap Paste."); return url.focus(); }
    }
    const link = url.value.trim();
    if (!/^https?:\/\/\S+$/i.test(link)) { say("That doesn't look like a link. It should start with https://"); return url.focus(); }
    go.disabled = true; say("Importing…");
    const shareId = /[?&]r=([0-9a-f-]{36})/i.exec(link)?.[1];
    if (shareId) {
      const { data } = await db.rpc("shared_recipe", { link: shareId });
      go.disabled = false;
      if (!data?.[0]) return say("That share link isn't available");
      const saved = await saveCopy(data[0]);
      say("In your recipes"); return view(saved);
    }
    const { data, error } = await db.functions.invoke("import-recipe", { body: { url: link } });
    go.disabled = false;
    if (!go.isConnected) return; // they left this screen
    if (error || data.error) {
      say(friendly(data?.error || error));
      return edit({ source_url: link });
    }
    say("Check it over, then press Save.");
    edit({ ...data.recipe, source_url: link });
  } }, go, url);
  page("add", el("h1", {}, "Add a recipe"),
    el("section", { className: "addhero" }, el("span", { className: "bigicon" }, ic("link")), el("h2", {}, "From a link"),
      el("p", {}, prefill ? `Get the recipe from ${new URL(prefill).host}?` : "Copy the link from a recipe website, TikTok or Instagram, then tap below."), form),
    listGroup("Other ways",
      listRow("Paste recipe text", { icon: "paste", sub: "From a message, notes or a site that won't import", onclick: textForm }),
      listRow("Type it in myself", { icon: "pencil", sub: "Fill in the boxes", onclick: () => edit({}) })));
  if (prefill) { url.value = prefill; label(); } // waits for a tap, as anyone could send you a link that opens this
}

// the wheel's pick slides up from the bottom
function winnerSheet(r, again) {
  const made = log.filter(x => x.recipe_id === r.id);
  const time = r.total_time || niceTime(totalMinutes(r));
  const facts = [time && el("strong", {}, time),
    made.length ? `Made ${made.length === 1 ? "once" : made.length + " times"}, last on ${shortDate(made[0].cooked_on)}` : "Not made yet"].filter(Boolean);
  const d = el("dialog", { className: "sheet winner", onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } },
    el("div", {}, el("i", { className: "grab", ariaHidden: "true" }),
      el("div", { className: "winpic" }, r.image ? picture(r, "hero") : el("div", { className: "hero blank" }), el("span", { className: "badge" }, "🎉 Tonight you're making")),
      el("h2", {}, r.title),
      el("p", { className: "meta" }, time && ic("clock"), ...facts.flatMap((f, i) => i ? [" · ", f] : [f])),
      el("button", { type: "button", className: "primary big", onclick: () => view(r) }, "Open recipe"),
      el("div", { className: "made" },
        el("button", { type: "button", onclick: () => planForm(r, () => {}) }, ic("calendar"), "Plan for later"),
        el("button", { type: "button", onclick: () => { d.close(); again(); } }, "↻ Spin again"))));
  document.body.append(d);
  d.showModal();
}

const spinOptions = { fresh: false, quick: false };
function wheel(cat = "all") {
  const cutoff = new Date(Date.now() - 14 * 864e5).toLocaleDateString("en-CA");
  let pool = [], shown = [], angle = 0, spinning = false;
  const option = (key, text) => {
    const b = el("button", { type: "button", className: "chip" + (spinOptions[key] ? " on" : ""), ariaPressed: String(spinOptions[key]),
      onclick: () => { spinOptions[key] = !spinOptions[key]; b.className = "chip" + (spinOptions[key] ? " on" : ""); b.ariaPressed = String(spinOptions[key]); b.firstChild.hidden = !spinOptions[key]; refresh(); } },
      Object.assign(ic("done"), { hidden: !spinOptions[key] }), text);
    return b;
  };
  const canvas = el("canvas", { width: 680, height: 680 });
  const draw = () => {
    const g = canvas.getContext("2d"), n = shown.length || 1, a = 2 * Math.PI / n;
    g.clearRect(0, 0, 680, 680);
    for (let i = 0; i < n; i++) {
      g.save(); g.translate(340, 340); g.rotate(i * a - Math.PI / 2);
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 336, 0, a); g.closePath();
      g.fillStyle = ["#a8432a", "#e0a458", "#5b7553", "#7a4e6d"][i % 4 === 0 && i === n - 1 ? 1 : i % 4]; g.fill();
      if (n > 1) { g.strokeStyle = "#faf7f2"; g.lineWidth = 2.5; g.stroke(); }
      // names on the left half are turned round so none are upside down
      const mid = (i + 0.5) * a - Math.PI / 2, left = Math.cos(mid) < -0.001;
      g.rotate(a / 2); if (left) g.rotate(Math.PI);
      g.fillStyle = "#fff"; g.font = "700 24px system-ui"; g.textAlign = left ? "left" : "right"; g.textBaseline = "middle";
      const t = shown[i]?.title || "";
      g.fillText(t.length > 20 ? t.slice(0, 19) + "…" : t, left ? -318 : 318, 0);
      g.restore();
    }
    g.beginPath(); g.arc(340, 340, 22, 0, 2 * Math.PI); g.fillStyle = "#faf7f2"; g.fill();
  };
  const spin = btn("Spin", () => {
    spin.disabled = spinning = true;
    const winner = pool[Math.floor(Math.random() * pool.length)];
    if (!shown.includes(winner)) shown[Math.floor(Math.random() * shown.length)] = winner;
    draw();
    const slice = 360 / shown.length, target = 360 - (shown.indexOf(winner) + 0.5) * slice;
    angle += 1800 + ((target - angle) % 360 + 360) % 360;
    canvas.style.transform = `rotate(${angle}deg)`;
    setTimeout(() => {
      spinning = false;
      spin.disabled = !pool.length;
      if (!canvas.isConnected) return; // they left this screen
      winnerSheet(winner, () => spin.click());
    }, 4100);
  }, "primary big");
  spin.textContent = "Spin the wheel";
  canvas.onclick = () => spin.click(); // does nothing while the button is disabled
  canvas.ariaHidden = "true"; // the Spin button is the keyboard and screen reader route
  const count = el("p", { className: "hint", role: "status" });
  // show up to 16 slices; every matching recipe still has an equal chance
  function refresh() {
    pool = recipes.filter(r => inCategory(r, cat) && matchesPicked(r) && matchesSearch(r, spinSearch)
      && !(spinOptions.fresh && log.some(x => x.recipe_id === r.id && x.cooked_on > cutoff))
      && !(spinOptions.quick && totalMinutes(r) > 30));
    count.textContent = pool.length ? `${pool.length} recipe${pool.length === 1 ? "" : "s"} on the wheel` : "Nothing matches. Try removing a word or a filter.";
    if (spinning) return;
    shown = [...pool].sort(() => Math.random() - 0.5).slice(0, 16);
    spin.disabled = !pool.length;
    draw();
  }
  page("wheel", el("h1", {}, "What shall we cook?"), wordSearch(spinSearch, refresh), chips(cat, wheel, spinSearch),
    count, el("div", { className: "wheelbox" }, canvas),
    el("div", { className: "spinopts" }, option("fresh", "Not made in 2 weeks"), option("quick", "30 min or less")), spin);
}

async function backup() {
  const file = new File([JSON.stringify({ categories, recipes, diary: log, plan }, null, 2)], "my-recipes-backup.json", { type: "application/json" });
  // phones and tablets get the share sheet; computers get a normal download
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const a = el("a", { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a); a.click(); a.remove();
  say(`Saved ${recipes.length} recipes to your downloads as ${file.name}`);
}

// ---- restore: adds back what's missing from a backup, and never changes or deletes what's already there
const text = v => typeof v === "string" ? v : "";
const list = v => Array.isArray(v) ? v.filter(x => x && typeof x === "object" && typeof x.id === "string") : [];
const same = (...parts) => parts.map(p => text(p).trim().toLowerCase()).join("|");
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// Works out what to add. `me` is the signed-in account's id
async function planRestore(saved, me) {
  // A backup from another account gets new ids, always the same ones, so restoring twice can't make doubles
  const newId = async id => {
    const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(me + id)));
    return [...b.slice(0, 16)].map(x => x.toString(16).padStart(2, "0")).join("").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5");
  };
  const idFor = x => x.user_id === me ? x.id : newId(x.id);
  const when = d => isNaN(Date.parse(d)) ? new Date().toISOString() : d;
  const add = { categories: [], recipes: [], cook_log: [], meal_plan: [] }, relink = [];

  // matches rows by id, or by what they say, and notes which id each saved row now has
  const sort = async (rows, current, key, make) => {
    const ids = new Map(), byId = new Set(current.map(x => x.id)), byKey = new Map(current.map(x => [key(x), x.id]));
    const added = [];
    for (const x of rows) {
      const id = await idFor(x), have = byId.has(id) ? id : byKey.get(key(x));
      ids.set(x.id, have || id);
      if (!have) { added.push(make(x, id)); byId.add(id); byKey.set(key(x), id); }
    }
    return [ids, added];
  };
  let catIds, recipeIds;
  [catIds, add.categories] = await sort(list(saved.categories).filter(c => text(c.name).trim()), categories, c => same(c.name),
    (c, id) => ({ id, name: c.name, kind: text(c.kind) || null }));
  [recipeIds, add.recipes] = await sort(list(saved.recipes).filter(r => text(r.title).trim()), recipes, r => same(r.title, r.ingredients, r.steps),
    (r, id) => ({ id, title: r.title, favourite: r.favourite === true, created_at: when(r.created_at),
      ...Object.fromEntries(["image", "source_url", "servings", "prep_time", "cook_time", "total_time", "ingredients", "steps", "notes", "tweaks"].map(k => [k, text(r[k])])),
      nutrition: r.nutrition && typeof r.nutrition === "object" ? r.nutrition : {},
      category_ids: [...new Set((Array.isArray(r.category_ids) ? r.category_ids : []).map(c => catIds.get(c)).filter(Boolean))] }));

  const dated = async (table, rows, current, day, make) => {
    const now = new Map(current.map(x => [x.id, x]));
    for (const x of list(rows)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(x[day]) || isNaN(Date.parse(x[day])) || !text(x.title)) continue;
      const id = await idFor(x), recipe_id = recipeIds.get(x.recipe_id) || null, have = now.get(id);
      if (!have) { add[table].push({ id, recipe_id, title: x.title, [day]: x[day], created_at: when(x.created_at), ...make(x) }); now.set(id, x); }
      // deleting a recipe unhooks its diary entries and plans, so hook them up again
      else if (!have.recipe_id && recipe_id) relink.push({ table, id, recipe_id });
    }
  };
  await dated("cook_log", saved.diary, log, "cooked_on",
    x => ({ rating: [1, 2, 3, 4, 5].includes(x.rating) ? x.rating : null, note: text(x.note), photo: text(x.photo) || null }));
  await dated("meal_plan", saved.plan, plan, "planned_on", () => ({}));
  return { add, relink };
}

async function runRestore({ add, relink }, progress) {
  const total = Object.values(add).reduce((n, rows) => n + rows.length, 0) + relink.length;
  let done = 0;
  const step = n => progress(Math.round(100 * (done += n) / total));
  for (const table of ["categories", "recipes", "cook_log", "meal_plan"]) {
    for (let i = 0; i < add[table].length; i += 100) {
      const rows = add[table].slice(i, i + 100);
      ok(await db.from(table).upsert(rows, { onConflict: "id", ignoreDuplicates: true })); // skips any that already exist
      step(rows.length);
    }
  }
  for (const { table, id, recipe_id } of relink) {
    ok(await db.from(table).update({ recipe_id }).eq("id", id).is("recipe_id", null));
    step(1);
  }
}

function restore() {
  const input = el("input", { type: "file", accept: ".json,application/json", hidden: true });
  input.onchange = async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    let saved;
    try { saved = JSON.parse(await file.text()); } catch { /* not a backup */ }
    if (!Array.isArray(saved?.recipes) || !Array.isArray(saved.categories)) return say("That isn't a My Recipes backup. Look for my-recipes-backup.json.");
    try {
      say("Checking the backup…");
      await load(); // so it compares with what you have right now
      const { data } = await db.auth.getSession();
      restoreForm(await planRestore(saved, data.session.user.id));
    } catch (e) { say(friendly(e)); }
  };
  document.body.append(input); // iPhones ignore a file picker that isn't on the page
  input.click();
}

function restoreForm(work) {
  const { add, relink } = work;
  const counts = [[add.recipes, "recipe"], [add.cook_log, "diary entry", "diary entries"], [add.meal_plan, "planned meal"], [add.categories, "category", "categories"]]
    .filter(([rows]) => rows.length).map(([rows, ...names]) => plural(rows.length, ...names));
  if (relink.length) counts.push(`${plural(relink.length, "link")} between recipes and your diary or plans`);
  if (!counts.length) return say("You already have everything in that backup");
  say("");
  const names = add.recipes.map(r => r.title), more = names.length - 5;
  const go = el("button", { type: "button", className: "primary big" }, "Restore");
  const problem = el("p", { role: "alert" }); // inside the pop-up, as messages sit dimmed behind it
  const d = modal(el("h2", {}, "Restore from this backup?"), el("p", {}, "This will add back:"),
    el("ul", { className: "restorelist" }, ...counts.map(c => el("li", {}, c))),
    ...(names.length ? [el("p", { className: "hint" }, names.slice(0, 5).join(", ") + (more > 0 ? ` and ${more} more` : ""))] : []),
    el("p", { className: "hint" }, "Nothing you have now is deleted, and recipes you've changed since keep your changes."), problem, go);
  go.onclick = async () => {
    go.disabled = true; go.textContent = "Restoring…"; problem.replaceChildren();
    try {
      await runRestore(work, percent => go.textContent = `Restoring… ${percent}%`);
      await load(); d.close(); settings();
      say(add.recipes.length ? `Restored ${plural(add.recipes.length, "recipe")}` : "Restored");
    } catch (e) {
      console.error(e); go.disabled = false; go.textContent = "Try again";
      say(""); problem.replaceChildren(el("strong", {}, "It stopped part way."), " What's been added is safe. Check your internet, then try again to carry on.");
    }
  };
}

const version = () => /[?&]v=(\d+)/.exec(document.querySelector("script[src*='app.js']")?.src || "")?.[1];
function settings() {
  const who = listRow("Signed in as", { value: "…" });
  db.auth.getSession().then(({ data }) => who.querySelector(".rowvalue").textContent = data.session?.user?.email || "");
  page("settings", el("h1", {}, "Settings"),
    listGroup("Recipes",
      listRow("Categories", { value: categories.length, onclick: categoriesPage }),
      listRow("Recipes saved", { value: recipes.length })),
    listGroup("Look", listRow("App icon", { value: iconName(appIcon), onclick: iconPage })),
    listGroup("Your data", listRow("Download a backup", { sub: "Recipes, diary and plans", onclick: backup }),
      listRow("Restore from a backup", { sub: "Adds back anything that's missing", onclick: restore })),
    listGroup("Account", who,
      listRow("Sign out", { cls: "danger", arrow: false, onclick: async () => { await db.auth.signOut(); recipes = []; categories = []; log = []; plan = []; login(); } })),
    version() && el("p", { className: "version" }, `My Recipes · version ${version()}`));
}

function categoriesPage() {
  const redraw = async () => { const y = scrollY; await load(); categoriesPage(); scrollTo(0, y); };
  const row = c => {
    const n = recipes.filter(r => r.category_ids?.includes(c.id)).length;
    const r = listRow(c.name, { value: `${n} recipe${n === 1 ? "" : "s"}` });
    const more = iconBtn("more", `More for ${c.name}: Edit, Delete`, () => menu(more, c.name, [
      ["Edit", async () => { if (await categoryForm(c)) categoriesPage(); }],
      ["Delete", async () => {
        if (!confirm(`Delete "${c.name}"? Your recipes are kept.`)) return;
        ok(await db.from("categories").delete().eq("id", c.id));
        if (filter.cat === c.id) filter.cat = "all";
        filter.picked.delete(c.id);
        redraw();
      }, "danger"]]), "plain");
    r.append(more);
    return r;
  };
  const backBtn = el("button", { type: "button", className: "backlink", onclick: settings }, ic("back"), "Settings");
  const newBtn = el("button", { type: "button", className: "primary pill", onclick: async () => { if (await categoryForm()) categoriesPage(); } }, ic("plus"), "New");
  page("settings", backBtn, el("div", { className: "listhead" }, el("h1", {}, "Categories"), newBtn),
    !categories.length && el("p", { className: "hint" }, "No categories yet. Tap New to make one."),
    ...groups().map(g => {
      const items = categories.filter(c => group(c) === g);
      if (!items.length) return null;
      const box = listGroup(g, ...items.map(row));
      if (!BUILT_IN.includes(g)) box.querySelector("h3").append(btn("Rename", async () => {
        const name = prompt("Rename group", g)?.trim();
        if (!name) return;
        const to = groups().find(x => x.toLowerCase() === name.toLowerCase()) || name;
        for (const c of items) ok(await db.from("categories").update({ kind: to }).eq("id", c.id));
        redraw();
      }, "link"));
      return box;
    }));
}

nav.onclick = e => {
  back = null;
  ({ home, add, wheel: () => wheel(), diary, settings })[e.target.closest("button")?.dataset.go]?.();
};

// a recipe sent in from the iPhone share menu: .../#add=<link>
function sharedLink() {
  const raw = /^#add=(.+)/.exec(location.hash)?.[1];
  if (!raw) return "";
  try {
    const link = /^https?:\/\//i.test(raw) ? raw : decodeURIComponent(raw);
    return /^https?:\/\//i.test(link) && new URL(link.trim()).host ? link.trim() : "";
  } catch { return ""; }
}

// ---- app icon: each person picks their own; the phone reads it when the app is added to the home screen
const APP_ICONS = [["pot", "Cooking pot"], ["book", "Cookbook"], ["bowl", "Mixing bowl"], ["noodle-red", "Noodle bowl, red"], ["noodle-teal", "Noodle bowl, teal"], ["classic", "Original"]];
const iconName = id => (APP_ICONS.find(x => x[0] === id) || APP_ICONS[0])[1];
function applyIcon(id) {
  if (!APP_ICONS.some(x => x[0] === id)) id = "pot";
  const set = (rel, href) => { const l = document.querySelector(`link[rel="${rel}"]`); if (l) l.href = href; };
  set("apple-touch-icon", `icons/${id}-180.png`); set("icon", `icons/${id}-192.png`); set("manifest", `icons/manifest-${id}.json`);
  return id;
}
let appIcon = applyIcon(new URLSearchParams(location.search).get("icon") || localStorage.getItem("appIcon"));

function iconPage() {
  const grid = el("div", { className: "iconpick" });
  const draw = () => grid.replaceChildren(...APP_ICONS.map(([id, name]) => {
    const on = id === appIcon;
    return el("button", { type: "button", className: on ? "on" : "", ariaPressed: String(on), onclick: async () => {
      appIcon = applyIcon(id); localStorage.setItem("appIcon", id); draw();
      // saved to your account too, because Safari and the home-screen app don't share settings on iPhone
      try { await db.auth.updateUser({ data: { app_icon: id } }); } catch {}
    } }, el("img", { src: `icons/${id}-180.png`, alt: "" }), el("span", {}, name), on && el("b", {}, ic("done")));
  }));
  draw();
  page("settings",
    el("button", { type: "button", className: "backlink", onclick: settings }, ic("back"), "Settings"),
    el("h1", {}, "App icon"),
    el("p", { className: "hint" }, "Pick the icon for your home screen. Everyone picks their own."),
    grid,
    listGroup("To change the icon on your iPhone",
      el("ol", { className: "iconsteps" },
        el("li", {}, "Press and hold the app on your home screen, then tap ", el("b", {}, "Remove App"), "."),
        el("li", {}, "Open ", el("b", {}, location.host + location.pathname), " in Safari and sign in."),
        el("li", {}, "Tap ", el("b", {}, "Share"), ", then ", el("b", {}, "Add to Home Screen"), "."))),
    el("p", { className: "hint" }, "Your recipes, diary and plans aren't touched. They're saved to your account."));
}

async function start() {
  say();
  const shared = new URLSearchParams(location.search).get("r");
  if (shared) return sharedView(shared);
  const { data } = await db.auth.getSession();
  if (!data.session) return login();
  const saved = data.session.user?.user_metadata?.app_icon;
  if (saved && saved !== appIcon && !new URLSearchParams(location.search).get("icon")) { appIcon = applyIcon(saved); localStorage.setItem("appIcon", appIcon); } // the account wins, so Safari matches what you picked in the app
  try { await load(); }
  catch { return app.replaceChildren(el("h2", {}, "Couldn't load your recipes"), btn("Try again", start, "primary")); }
  const link = sharedLink();
  if (!link) return home();
  history.replaceState(null, "", location.pathname + location.search); // so a refresh doesn't import twice
  add(link);
}
addEventListener("hashchange", () => sharedLink() && start());
start();
