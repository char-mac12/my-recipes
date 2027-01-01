# 🍳 My Recipes

A personal recipe app. I built it to replace RecipeBox, which kept pushing me to pay for a subscription.

It runs on the free tiers of GitHub Pages and Supabase. It works on a laptop, but it's mostly made for an iPhone home screen.

**App:** https://char-mac12.github.io/my-recipes/ (private accounts only, there's no sign-up)

<p align="center">
  <img src="screenshots/demo.gif" width="360" alt="A tour of the app: importing a recipe from a link, searching by ingredient, changing servings, switching to UK units, spinning the wheel, planning a meal and the year in food">
</p>

<p align="center"><sub>Shown with made-up recipes.</sub></p>

## What it does

**Saving recipes**
- Import from a link, paste in text, or type it yourself
- Send a page straight from the iPhone share menu ([set up](#add-from-the-iphone-share-menu))
- Share a recipe with a link that works without an account
- No photo? Use an emoji on a coloured background

**Finding something to cook**
- Search by several words at once, such as "lemon, chicken"
- Favourites, want to try, and categories in groups
- Spin the wheel to have one picked for you

**Cooking**
- Cooking mode: one step at a time in big text, with timers that start from the step ("bake for 35 minutes")
- Send to Reminders: copies the ingredients you still need (ticked ones are left out), ready to paste into an Apple Reminders list
- Change the servings and the ingredients scale to match
- Switch cups, ounces and °F to grams, ml and °C
- Keep the screen on, and tick off ingredients and steps
- Pin your own tweaks for next time

**Keeping track**
- A diary of what you made, with photos and ratings
- A calendar for planning meals
- A yearly round-up of your cooking
- Download a backup, and restore anything missing from it

## How it's built

Plain HTML, CSS and JavaScript with no build step, and Supabase for sign-in, data and photos. The Supabase library is kept in `docs/lib/`, so no code loads from anywhere else.

| Folder | What's in it |
|---|---|
| `docs/` | The app itself, served by GitHub Pages |
| `supabase/` | Database setup, plus the function that imports recipes from links |
| `scripts/` | One-off scripts I used to move my recipes over from RecipeBox |

Each account can only see its own recipes, enforced by row level security in the database. The key in `docs/config.js` is the publishable one, which is meant to be public.

## Set up your own copy

### 1. Supabase
1. Create a project.
2. In the SQL Editor, run these files from `supabase/` in order: `schema.sql`, `diary.sql`, `update2.sql`, `update3.sql`, `update4.sql`, `update5.sql`, `update6.sql`.
3. In the Authentication sign-in settings, turn off "Allow new users to sign up" and leave anonymous sign-ins off. **Do this before you publish**, as it's what actually stops strangers making accounts.
4. In Authentication > Users, choose Add user and tick auto-confirm. This is the only way to make an account.
5. In Edge Functions, create a function called `import-recipe`, paste in `supabase/import-recipe.ts` and deploy it. Then turn off JWT verification in its settings (the code checks you're signed in itself).

### 2. GitHub Pages
1. Fork or copy this repo.
2. Put your own project URL and publishable key in `docs/config.js`. **Never put the secret or `service_role` key there.** Put the same project URL in the `Content-Security-Policy` line of `docs/index.html`, or the app won't be able to connect.
3. In the repo's Settings > Pages, deploy from the `main` branch and the `/docs` folder.

### 3. iPhone
Open your Pages address in Safari, tap Share > Add to Home Screen, then sign in inside the app.

## Add from the iPhone share menu

In the Shortcuts app, make a new shortcut and turn on "Show in Share Sheet" in its ⓘ details. Add these actions:

1. **Get URLs from Input**, using the Shortcut Input
2. **URL Encode**
3. **Text**: `https://char-mac12.github.io/my-recipes/#add=` followed by the encoded text, with no space (use your own address if you've made a copy)
4. **Open URLs**, using that text

Tap Import when it opens. It opens in Safari rather than the home screen app, so sign in there the first time.
