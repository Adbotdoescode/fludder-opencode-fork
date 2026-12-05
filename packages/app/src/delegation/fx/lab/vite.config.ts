// Standalone harness for the fx lab, independent of the app router:
//   cd packages/app && bunx vite --config src/delegation/fx/lab/vite.config.ts
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import solid from "vite-plugin-solid"

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  // keep the dependency cache away from the main app's dev server
  cacheDir: join(tmpdir(), "delegation-fx-lab-vite"),
  plugins: [solid()],
  server: { port: 4747, strictPort: false },
})
