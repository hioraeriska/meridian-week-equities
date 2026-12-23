import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const source = join(here, "PREDICTED.json");
// Fail loudly rather than emit a partial bind file: the scorer needs the
// exact signed receipt bytes, copied verbatim and deterministically.
const parsed: unknown = JSON.parse(readFileSync(source, "utf8"));
if (!parsed || typeof parsed !== "object" || !("handle" in parsed)) {
  throw new Error("PREDICTED.json missing handle");
}
mkdirSync(outDir, { recursive: true });
copyFileSync(source, join(outDir, "PREDICTED.json"));
