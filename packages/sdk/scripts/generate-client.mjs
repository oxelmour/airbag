import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { renderVisitor } from "@codama/renderers-js";
import { createFromJson } from "codama";

const sdkRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const programRoot = resolve(sdkRoot, "../../programs/airbag");
const generatedRoot = resolve(sdkRoot, "src/generated");
const idlPath = resolve(generatedRoot, "airbag.json");

mkdirSync(generatedRoot, { recursive: true });
execFileSync("cargo", ["build-sbf"], {
  cwd: programRoot,
  env: {
    ...process.env,
    CODAMA_IDL_OUT: idlPath,
    GENERATE_IDL: "1",
  },
  stdio: "inherit",
});

const codama = createFromJson(readFileSync(idlPath, "utf8"));
await codama.accept(
  renderVisitor(sdkRoot, {
    deleteFolderBeforeRendering: true,
    formatCode: true,
    generatedFolder: "src/generated/client",
    importExtension: "js",
    kitImportStrategy: "rootOnly",
    syncPackageJson: false,
  })
);

writeFileSync(
  resolve(generatedRoot, "README.md"),
  "# Generated Codama client\n\nDo not edit files in this directory by hand. Run `pnpm gen` from the repository root to regenerate the IDL and Kit client.\n"
);
