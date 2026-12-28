# My Recipes: setup

## 1. Supabase
1. Create a project.
2. SQL Editor: run all of `supabase/schema.sql`, then `supabase/diary.sql`, then `supabase/update2.sql`, then `supabase/update3.sql`, then `supabase/update4.sql`, then `supabase/update5.sql`.
3. Authentication > Users > Add user (tick auto-confirm). This is the only way accounts get made.
4. In the Authentication sign-in settings, turn OFF "Allow new users to sign up" and leave anonymous sign-ins off.
   Do this before you publish: there's no sign-up button, but this is what actually stops people.
5. Edge Functions > deploy a new function via the editor. Name it `import-recipe`, paste all of
   `supabase/import-recipe.ts`, deploy, then turn off JWT verification in its settings
   (the code checks you are signed in itself).

## 2. GitHub Pages
1. Put your project URL and publishable key in `docs/config.js`.
   The publishable key is fine to be public. Never put the secret / service_role key in here.
2. Create a repo and upload the `docs` folder (keep the folder name).
3. Repo Settings > Pages > Deploy from a branch > `main`, folder `/docs`.

## 3. iPhone
Open your Pages address in Safari, Share > Add to Home Screen, then sign in inside the app.

## Add from the iPhone share menu

In the Shortcuts app, make a shortcut and turn on "Show in Share Sheet" (in its ⓘ details). Add these actions:

1. Get URLs from Shortcut Input
2. URL Encode
3. Text: `https://char-mac12.github.io/my-recipes/#add=` followed by the encoded text
4. Open URLs (the Text)

It opens in Safari, so sign in there the first time.
