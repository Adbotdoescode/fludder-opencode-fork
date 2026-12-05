# Fludder website

A single static page for Fludder: no build step, no dependencies. Fonts come from Google Fonts with system
fallbacks; everything else is in this folder. The page is built around explaining Agentic Fractalling, the framework
the app runs on.

Preview locally from the repo root:

```sh
python3 -m http.server -d website 8080
# open http://localhost:8080
```

Deploy by uploading the folder as-is. `vercel.json` configures a Vercel static deploy (clean URLs, cache headers:
assets cache for a week, CSS/JS for an hour since their file names are not hashed). Set the Vercel project's root
directory to `website/`.

Layout:

- `index.html` is the whole page: hero, what Agentic Fractalling is, the framework diagram, why it's cheaper (measured results, worked
  examples and calculator), when not to delegate, the water model, features, FAQ, download.
- `css/chrome.css` is the app's chrome kit, ported from `packages/app/src/delegation/fx/chrome/chrome.css`, with a dark palette added.
- `css/site.css` holds the page layout, base sections and responsive rules.
- `css/delegation.css` styles the Agentic Fractalling sections and the diagram.
- `js/site.js` handles the pointer glint on chrome rims, OS detection, the download button state, hero rain, the
  scroll flood, reveal-on-scroll and copy buttons.
- `js/diagram.js` draws the scroll-driven Agentic Fractalling tree (inline SVG) in the "How it works" section.
- `js/calc.js` is the project-size calculator. Its constants and prices mirror `engine/config.py` and
  `engine/water.py`. Keep them in sync if those change.
- `assets/` holds app screenshots (JPEG, each under 400 KB).

The macOS release is not published yet, so the download buttons show "Download for macOS — coming soon" and point
people to building from source. To turn them on, set `DOWNLOAD_URL` at the top of `js/site.js` to the release asset,
for example `https://github.com/Adbotdoescode/fludder/releases/latest/download/Fludder-macOS-arm64.zip`.
