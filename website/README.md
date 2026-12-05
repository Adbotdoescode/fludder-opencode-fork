# Flood Fill website

A single static page for Flood Fill: no build step, no dependencies. Fonts come from Google Fonts with system
fallbacks; everything else is in this folder.

Preview locally from the repo root:

```sh
python3 -m http.server -d website 8080
# open http://localhost:8080
```

Deploy by uploading the folder as-is (GitHub Pages, Netlify, Vercel static, any web server).

Layout:

- `index.html` is the whole page.
- `css/chrome.css` is the app's chrome kit, ported from `packages/app/src/delegation/fx/chrome/chrome.css`, with a dark palette added.
- `css/site.css` holds the page layout, sections and responsive rules.
- `js/site.js` handles the pointer glint on chrome rims, OS detection for the download button, hero rain, the scroll
  flood, reveal-on-scroll and the water calculator.
- `assets/` holds app screenshots (JPEG, each under 400 KB).

The download button links to
`https://github.com/Adbotdoescode/flood-fill/releases/latest/download/Flood-Fill-macOS-arm64.zip`, so it needs a
GitHub Release whose asset is named exactly `Flood-Fill-macOS-arm64.zip`. On non-macOS visitors the page shows
"macOS only for now" and a "Build from source" link instead.
