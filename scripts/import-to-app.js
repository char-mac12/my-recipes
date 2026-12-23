// One-off import. Open YOUR recipe app, sign in, paste this whole file into the browser console,
// then click the button that appears and pick recipebox-export.json.
async function importRecipeBox(file, progress) {
  const list = JSON.parse(await file.text()).recipebox;
  if (!Array.isArray(list)) throw new Error("That isn't a RecipeBox export file");
  const key = r => (r.title + "|" + r.ingredients).toLowerCase();
  const have = new Set(recipes.map(key));
  const ids = new Map(categories.map(c => [c.name.toLowerCase(), c.id]));
  let added = 0;
  for (const [i, x] of list.entries()) {
    if (!x.title || have.has(key(x))) continue;
    progress(`Importing ${i + 1} of ${list.length}…`);
    const category_ids = new Set();
    for (let name of x.categories || []) {
      if (name.toLowerCase() === "want to try") name = "Want to try (RecipeBox)";
      if (!ids.has(name.toLowerCase())) {
        const row = ok(await db.from("categories").insert({ name }).select().single());
        ids.set(name.toLowerCase(), row.id);
      }
      category_ids.add(ids.get(name.toLowerCase()));
    }
    const row = { category_ids: [...category_ids], favourite: !!x.favourite };
    for (const k of ["title", "image", "source_url", "servings", "prep_time", "cook_time", "total_time", "ingredients", "steps", "notes"]) row[k] = x[k] || "";
    if (!isNaN(Date.parse(x.created_at))) row.created_at = x.created_at;
    if (x.photo?.startsWith("data:image/")) row.image = await uploadPhoto(await (await fetch(x.photo)).blob());
    ok(await db.from("recipes").insert(row));
    have.add(key(x)); added++;
  }
  return added;
}

{
  const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json" });
  input.style.cssText = "position:fixed;top:10px;left:10px;z-index:99;background:#fff;padding:12px;border:3px solid #a8432a";
  input.onchange = async () => {
    try {
      await load();
      const added = await importRecipeBox(input.files[0], console.log);
      await load(); input.remove(); home(); say(`Imported ${added} recipes`);
    } catch (e) { console.error("Stopped:", e.message, "- choose the file again to carry on"); input.value = ""; }
  };
  document.body.append(input);
}
