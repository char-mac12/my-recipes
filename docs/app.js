const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const app = document.getElementById("app"), nav = document.getElementById("nav");
let recipes = [], categories = [], log = [], wakeLock = null;
const filter = { q: "", cat: "all", sort: "new" };

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k || k === 0));
  return e;
}
const btn = (text, onclick, cls = "") => el("button", { type: "button", textContent: text, onclick, className: cls });
let msgTimer;
function say(text) {
  const m = document.getElementById("msg");
  clearTimeout(msgTimer);
  m.textContent = text || ""; m.hidden = !text;
  if (text) msgTimer = setTimeout(() => m.hidden = true, 5000);
}
function page(tab, ...kids) {
  wakeLock?.release(); wakeLock = null;
  document.querySelectorAll("dialog").forEach(d => d.remove());
  document.body.classList.toggle("login", tab === "login");
  app.replaceChildren(...kids.filter(Boolean));
  nav.hidden = tab === "login";
  for (const b of nav.children) b.classList.toggle("on", b.dataset.go === tab);
  scrollTo(0, 0);
}
const ok = ({ data, error }) => { if (error) { say(error.message); throw error; } return data; };

async function load() {
  [recipes, categories] = await Promise.all([
    db.from("recipes").select("*").order("created_at", { ascending: false }).then(ok),
    db.from("categories").select("*").order("name").then(ok),
  ]);
  const { data, error } = await db.from("cook_log").select("*").order("cooked_on", { ascending: false }).order("created_at", { ascending: false });
  log = data || [];
  if (error) say("Diary isn't set up yet: run supabase/diary.sql");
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
        error ? say(error.message) : start();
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
const inCategory = (r, cat) => cat === "all" || (cat === "fav" ? r.favourite : r.category_ids.includes(cat));

async function toggleFavourite(r) {
  ok(await db.from("recipes").update({ favourite: !r.favourite }).eq("id", r.id));
  r.favourite = !r.favourite;
}

function chips(current, pick) {
  return el("div", { className: "chips" }, ...[["all", "All"], ["fav", "♥ Favourites"], ...categories.map(c => [c.id, c.name])]
    .map(([id, name]) => btn(name, () => pick(id), "chip" + (current === id ? " on" : ""))));
}

function home() {
  const grid = el("div", { className: "grid" });
  const sorts = {
    new: (a, b) => b.created_at.localeCompare(a.created_at),
    old: (a, b) => a.created_at.localeCompare(b.created_at),
    az: (a, b) => a.title.localeCompare(b.title),
    za: (a, b) => b.title.localeCompare(a.title),
    quick: (a, b) => minutes(a.total_time) - minutes(b.total_time) || 0,
  };
  const draw = () => {
    const found = recipes
      .filter(r => inCategory(r, filter.cat) && (r.title + " " + r.ingredients).toLowerCase().includes(filter.q.toLowerCase()))
      .sort(sorts[filter.sort]);
    grid.replaceChildren(...found.map(r => el("div", { className: "card", onclick: () => view(r) },
      picture(r, "pic"),
      el("span", {}, el("strong", {}, r.title), el("small", {}, r.total_time || "")),
      el("button", { className: "heart", type: "button", ariaLabel: "Favourite", textContent: r.favourite ? "♥" : "♡",
        style: "background:none;border:0", onclick: async e => { e.stopPropagation(); await toggleFavourite(r); draw(); } }))));
    if (!found.length) grid.replaceChildren(el("p", {}, recipes.length ? "Nothing matches." : "No recipes yet. Tap Add to save your first."));
  };
  const sort = el("select", { ariaLabel: "Sort", onchange: () => { filter.sort = sort.value; draw(); } },
    ...[["new", "Recently saved"], ["old", "Oldest saved"], ["az", "A to Z"], ["za", "Z to A"], ["quick", "Quickest"]]
      .map(([value, text]) => el("option", { value }, text)));
  sort.value = filter.sort;
  page("home", el("h1", {}, "My Recipes"),
    el("input", { type: "search", placeholder: "Search name or ingredient", value: filter.q, oninput: e => { filter.q = e.target.value; draw(); } }),
    chips(filter.cat, id => { filter.cat = id; home(); }), sort, grid);
  draw();
}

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

function modal(...kids) {
  const d = el("dialog", { onclose: () => d.remove(), onclick: e => { if (e.target === d) d.close(); } },
    el("div", {}, ...kids));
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
  const note = el("textarea", { rows: 3, value: entry.note || "", placeholder: "e.g. needs more garlic" });
  const picker = el("div", { className: "stars" });
  const drawStars = () => picker.replaceChildren(...[1, 2, 3, 4, 5].map(n => {
    const b = btn(n <= rating ? "★" : "☆", () => { rating = rating === n ? 0 : n; drawStars(); });
    b.ariaLabel = `${n} stars`; b.ariaPressed = String(n <= rating);
    return b;
  }));
  drawStars();
  const save = el("button", { className: "primary" }, "Save");
  const d = modal(el("h2", {}, entry.title),
    el("form", { onsubmit: async e => {
      e.preventDefault();
      save.disabled = true;
      const row = { cooked_on: date.value, rating: rating || null, note: note.value.trim() };
      try {
        ok(await (entry.id ? db.from("cook_log").update(row).eq("id", entry.id)
          : db.from("cook_log").insert({ ...row, recipe_id: entry.recipe_id, title: entry.title })));
        await load(); d.close(); say("Saved to your diary"); done();
      } catch (err) { say(err.message); save.disabled = false; d.close(); }
    } }, el("label", {}, "Date", date), el("p", {}, "Rating (optional)"), picker, el("label", {}, "Note (optional)", note),
      el("div", { className: "row" }, save, btn("Cancel", () => d.close()))));
}

function diary() {
  page("diary", el("h1", {}, "Cooking diary"),
    !log.length && el("p", {}, "Nothing yet. Open a recipe and tap “I made this”."),
    el("div", { className: "entries" }, ...log.map(x => {
      const r = recipes.find(r => r.id === x.recipe_id);
      return el("article", { className: "entry" },
        el("small", {}, niceDate(x.cooked_on)), el("h3", {}, x.title),
        x.rating && el("div", { className: "rating", ariaLabel: `${x.rating} out of 5` }, stars(x.rating)),
        x.note && el("p", { className: "pre" }, x.note),
        el("div", { className: "row" }, r && btn("Recipe", () => view(r)), btn("Edit", () => logForm(x, diary)),
          btn("Delete", async () => {
            if (!confirm("Delete this diary entry?")) return;
            ok(await db.from("cook_log").delete().eq("id", x.id));
            await load(); diary();
          })));
    })));
}

const lines = t => (t || "").split("\n").map(x => x.trim()).filter(Boolean);
const tickList = (tag, text) => el(tag, {}, ...lines(text).map(x => el("li", { onclick: e => e.currentTarget.classList.toggle("done") }, x)));

function view(r) {
  const heart = btn(r.favourite ? "♥ Favourite" : "♡ Favourite", async () => {
    await toggleFavourite(r); heart.textContent = r.favourite ? "♥ Favourite" : "♡ Favourite";
  });
  const facts = [["Prep", r.prep_time], ["Cook", r.cook_time], ["Total", r.total_time], ["Serves", r.servings]].filter(f => f[1]);
  const awake = el("input", { type: "checkbox", onchange: async () => {
    try {
      if (awake.checked) wakeLock = await navigator.wakeLock.request("screen");
      else await wakeLock?.release();
    } catch { awake.checked = false; say("Your phone wouldn't keep the screen on"); }
  } });
  const names = categories.filter(c => r.category_ids.includes(c.id)).map(c => c.name).join(" · ");
  const made = log.filter(x => x.recipe_id === r.id); // newest first
  page("home",
    el("div", { className: "row" }, btn("‹ Back", home), heart, btn("Share", () => share(r)), btn("Edit", () => edit(r))),
    el("h2", {}, r.title), el("p", {}, names), r.image && picture(r, "hero"),
    el("div", { className: "made" },
      btn("✓ I made this", () => logForm({ recipe_id: r.id, title: r.title }, () => view(r)), "primary"),
      el("span", {}, made.length ? `Made ${made.length === 1 ? "once" : made.length + " times"} · last on ${niceDate(made[0].cooked_on)}` : "Not made yet")),
    el("div", { className: "facts" }, ...facts.map(([k, v]) => el("div", {}, el("small", {}, k), v))),
    "wakeLock" in navigator && el("label", { className: "check" }, awake, "Keep screen on while cooking"),
    el("div", { className: "columns" },
      el("section", {}, el("h3", {}, "Ingredients"), tickList("ul", r.ingredients)),
      el("section", {}, el("h3", {}, "Method"), tickList("ol", r.steps))),
    r.notes && el("h3", {}, "Notes"), el("p", { className: "pre" }, r.notes || ""),
    /^https?:\/\//i.test(r.source_url || "") && el("p", {}, el("a", { href: r.source_url, target: "_blank", rel: "noopener" }, "Original page")),
    btn("Delete recipe", async () => {
      if (!confirm("Delete this recipe?")) return;
      ok(await db.from("recipes").delete().eq("id", r.id));
      await load(); home();
    }));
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

async function addCategory() {
  const name = prompt("New category name")?.trim();
  if (!name) return null;
  const row = ok(await db.from("categories").insert({ name }).select().single());
  categories.push(row); categories.sort((a, b) => a.name.localeCompare(b.name));
  return row;
}

function edit(r) {
  const inputs = {};
  const field = (key, label, tag = "input", props = {}) =>
    el("label", {}, label, inputs[key] = el(tag, { value: r[key] || "", ...props }));
  const chosen = new Set(r.category_ids || []);
  const boxes = el("div");
  const drawBoxes = () => boxes.replaceChildren(...categories.map(c => el("label", { className: "check" },
    el("input", { type: "checkbox", checked: chosen.has(c.id), onchange: e => e.target.checked ? chosen.add(c.id) : chosen.delete(c.id) }), c.name)));
  drawBoxes();
  const file = el("input", { type: "file", accept: "image/*" });
  const save = el("button", { className: "primary" }, "Save");
  const form = el("form", { onsubmit: async e => {
    e.preventDefault();
    save.disabled = true;
    try {
      const row = { category_ids: [...chosen] };
      for (const [k, i] of Object.entries(inputs)) row[k] = i.value.trim();
      if (file.files[0]) row.image = await uploadPhoto(file.files[0]);
      const saved = ok(await (r.id ? db.from("recipes").update(row).eq("id", r.id) : db.from("recipes").insert(row)).select().single());
      await load(); say("Saved"); view(saved);
    } catch (err) { say(err.message); save.disabled = false; }
  } },
    field("title", "Title", "input", { required: true }),
    el("label", {}, "Picture from your phone", file),
    field("image", "or picture link", "input", { type: "url" }),
    field("source_url", "Source link", "input", { type: "url" }),
    field("servings", "Servings"), field("prep_time", "Prep time", "input", { placeholder: "e.g. 15 min" }),
    field("cook_time", "Cook time"), field("total_time", "Total time", "input", { placeholder: "e.g. 1 hr 10 min" }),
    el("p", {}, "Categories"), boxes, btn("+ New category", async () => { const c = await addCategory(); if (c) { chosen.add(c.id); drawBoxes(); } }),
    field("ingredients", "Ingredients (one per line)", "textarea", { rows: 10 }),
    field("steps", "Instructions (one step per line)", "textarea", { rows: 10 }),
    field("notes", "Notes", "textarea", { rows: 3 }),
    el("div", { className: "row" }, save, btn("Cancel", () => r.id ? view(r) : add())));
  page(r.id ? "home" : "add", el("h2", {}, r.id ? "Edit recipe" : "New recipe"), form);
}

function add() {
  const url = el("input", { type: "url", placeholder: "https://…", required: true });
  const go = el("button", { className: "primary" }, "Import");
  page("add", el("h1", {}, "Add a recipe"),
    el("form", { onsubmit: async e => {
      e.preventDefault();
      go.disabled = true; say("Importing…");
      const link = url.value.trim();
      const { data, error } = await db.functions.invoke("import-recipe", { body: { url: link } });
      go.disabled = false;
      if (!go.isConnected) return; // they left this screen
      if (error || data.error) {
        say(data?.error || error.message);
        return edit({ source_url: link });
      }
      say("Check it over, then press Save.");
      edit({ ...data.recipe, source_url: link });
    } }, el("label", {}, "Paste a recipe link", url), go),
    el("p", {}, "or"), btn("Type it in myself", () => edit({})));
}

function wheel(cat = "all") {
  const pool = recipes.filter(r => inCategory(r, cat));
  const canvas = el("canvas", { width: 680, height: 680 });
  // show up to 16 slices; every recipe in the category still has an equal chance
  let shown = [...pool].sort(() => Math.random() - 0.5).slice(0, 16), angle = 0;
  const draw = () => {
    const g = canvas.getContext("2d"), n = shown.length || 1, a = 2 * Math.PI / n;
    g.clearRect(0, 0, 680, 680);
    for (let i = 0; i < n; i++) {
      g.save(); g.translate(340, 340); g.rotate(i * a - Math.PI / 2);
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 336, 0, a); g.closePath();
      g.fillStyle = ["#a8432a", "#e0a458", "#5b7553", "#7a4e6d"][i % 4 === 0 && i === n - 1 ? 1 : i % 4]; g.fill();
      g.rotate(a / 2); g.fillStyle = "#fff"; g.font = "600 24px system-ui"; g.textAlign = "right"; g.textBaseline = "middle";
      const t = shown[i]?.title || "";
      g.fillText(t.length > 20 ? t.slice(0, 19) + "…" : t, 320, 0);
      g.restore();
    }
  };
  const spin = btn("Spin", () => {
    spin.disabled = true;
    const winner = pool[Math.floor(Math.random() * pool.length)];
    if (!shown.includes(winner)) shown[Math.floor(Math.random() * shown.length)] = winner;
    draw();
    const slice = 360 / shown.length, target = 360 - (shown.indexOf(winner) + 0.5) * slice;
    angle += 1800 + ((target - angle) % 360 + 360) % 360;
    canvas.style.transform = `rotate(${angle}deg)`;
    setTimeout(() => {
      spin.disabled = false;
      if (!canvas.isConnected) return; // they left this screen
      const d = modal(
        el("p", {}, "🎉 Tonight you're making"), el("h2", {}, winner.title),
        winner.image && picture(winner, "hero"),
        el("div", { className: "row center" }, btn("Open recipe", () => view(winner), "primary"),
          btn("Spin again", () => { d.close(); spin.click(); }), btn("Close", () => d.close())));
    }, 4100);
  }, "primary");
  spin.disabled = !pool.length;
  page("wheel", el("h1", {}, "What shall we cook?"), chips(cat, wheel),
    el("div", { className: "wheelbox" }, canvas), el("div", { className: "row center" }, spin),
    !pool.length && el("p", {}, "No recipes in this category yet."));
  draw();
}

async function backup() {
  const file = new File([JSON.stringify({ categories, recipes, diary: log }, null, 2)], "my-recipes-backup.json", { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  el("a", { href: URL.createObjectURL(file), download: file.name }).click();
}

function settings() {
  page("settings", el("h1", {}, "Settings"), el("h3", {}, "Categories"),
    ...categories.map(c => el("div", { className: "row" }, el("strong", { style: "flex:1" }, c.name),
      btn("Rename", async () => {
        const name = prompt("Rename category", c.name)?.trim();
        if (!name) return;
        ok(await db.from("categories").update({ name }).eq("id", c.id)); await load(); settings();
      }),
      btn("Delete", async () => {
        if (!confirm(`Delete "${c.name}"? Your recipes are kept.`)) return;
        ok(await db.from("categories").delete().eq("id", c.id));
        if (filter.cat === c.id) filter.cat = "all";
        await load(); settings();
      }))),
    btn("+ New category", async () => { if (await addCategory()) settings(); }, "primary"),
    el("h3", {}, "Your data"), btn("Download backup", backup),
    el("h3", {}, "Account"), btn("Sign out", async () => { await db.auth.signOut(); recipes = []; categories = []; log = []; login(); }));
}

nav.onclick = e => ({ home, add, wheel: () => wheel(), diary, settings })[e.target.dataset.go]?.();

async function start() {
  say();
  const { data } = await db.auth.getSession();
  if (!data.session) return login();
  await load(); home();
}
start();
