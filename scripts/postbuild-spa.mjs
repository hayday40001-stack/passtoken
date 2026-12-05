// The artifact host rejects literal U+FFFD; all occurrences in the bundle are inside JS string literals.
import { readFileSync, writeFileSync } from "fs";
const f = "dist-spa/index.html";
writeFileSync(f, readFileSync(f, "utf8").replaceAll("�", "\\uFFFD"));
