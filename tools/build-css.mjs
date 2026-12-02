// Release tooling: builds the DaisyUI + Tailwind CSS that ships prebuilt in the Python package.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const path = file => fileURLToPath(new URL(`../${file}`, import.meta.url));
// Tailwind scans its working directory for class names: the templates, plus the renderer named in tools/app.css.
execFileSync("npx", ["@tailwindcss/cli", "-i", path("tools/app.css"), "-o", path("src/featherbi/assets/app.css"), "--minify"], {
  cwd: path("src/featherbi/templates"),
  stdio: "inherit",
});
