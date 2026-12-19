import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { orbSvg, batterySvg } = require("./ui-kit.cjs");
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "svg");
mkdirSync(outDir, { recursive: true });

const levels = [97, 50, 14];
const themes = ["light", "dark"];
const written = [];

for (const theme of themes) {
  for (const level of levels) {
    const orbName = `quota-orb-${theme}-${level}.svg`;
    writeFileSync(join(outDir, orbName), orbSvg(level, theme) + "\n");
    written.push(orbName);

    const capName = `quota-battery-${theme}-${level}.svg`;
    writeFileSync(join(outDir, capName), batterySvg(level, theme) + "\n");
    written.push(capName);
  }
}

// Default 97% aliases for quick preview/use.
for (const theme of themes) {
  writeFileSync(join(outDir, `quota-orb-${theme}.svg`), orbSvg(97, theme) + "\n");
  writeFileSync(join(outDir, `quota-battery-${theme}.svg`), batterySvg(97, theme) + "\n");
  written.push(`quota-orb-${theme}.svg`, `quota-battery-${theme}.svg`);
}

writeFileSync(join(outDir, "index.json"), JSON.stringify({ files: written }, null, 2) + "\n");
console.log(`wrote ${written.length} SVG files to ${outDir}`);
