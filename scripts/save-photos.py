"""Copies the pictures stored on RecipeBox into the export file, so they survive if your account closes.
Usage: python3 save-photos.py recipebox-export.json   (writes recipebox-export-with-photos.json)"""
import base64, json, sys, time, urllib.parse, urllib.request
from pathlib import Path

BUCKET = "https://my-recipe-box-app.s3.us-east-2.amazonaws.com/"
source = Path(sys.argv[1])
data = json.loads(source.read_text(encoding="utf-8"))
todo = [r for r in data["recipebox"] if "my-recipe-box-app" in (r.get("image") or "") and not r.get("photo")]
failed = []
for n, recipe in enumerate(todo, 1):
    # some pictures only exist at RecipeBox's doubled-up address, so try both
    addresses = [recipe["image"]]
    if recipe["image"].startswith("https://s3."):
        addresses.append(BUCKET + recipe["image"])
    for address in addresses:
        try:
            url = urllib.parse.quote(address, safe=":/?&=%")
            with urllib.request.urlopen(url, timeout=30) as response:
                kind = response.headers.get_content_type()
                body = response.read()
            if not kind.startswith("image/"):
                kind = "image/jpeg"
            recipe["image"] = address
            recipe["photo"] = f"data:{kind};base64,{base64.b64encode(body).decode()}"
            print(f"{n}/{len(todo)} {recipe['title']}")
            break
        except Exception as error:
            problem = error
    else:
        failed.append(recipe["title"])
        print(f"{n}/{len(todo)} FAILED {recipe['title']}: {problem}")
    time.sleep(0.3)
out = source.with_name(source.stem + "-with-photos.json")
out.write_text(json.dumps(data), encoding="utf-8")
print(f"Saved {out}. {len(todo) - len(failed)} pictures copied, {len(failed)} failed.")
