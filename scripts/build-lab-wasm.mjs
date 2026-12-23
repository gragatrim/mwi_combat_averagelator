// Regenerate the checked-in Vite asset after changing duel.c. Regular web
// builds do not require a C toolchain.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const toolchains = join(homedir(), ".rustup", "toolchains");
const paths = [process.env.PATH];
if (existsSync(toolchains)) {
  for (const toolchain of readdirSync(toolchains)) {
    const lib = join(toolchains, toolchain, "lib", "rustlib");
    if (!existsSync(lib)) continue;
    for (const host of readdirSync(lib)) {
      const bin = join(lib, host, "bin", "gcc-ld");
      if (existsSync(join(bin, "wasm-ld"))) paths.push(bin);
    }
  }
}
execFileSync(
  "clang",
  [
    "--target=wasm32",
    "-ffp-contract=off",
    "-O3",
    "-mbulk-memory",
    "-Wall",
    "-Wextra",
    "-nostdlib",
    "-Wl,--no-entry,--export=fight,--export=io,--allow-undefined,--initial-memory=8388608,--strip-all",
    "duel.c",
    "-o",
    "duel.wasm",
  ],
  {
    cwd: new URL("../src/engine/labyrinth/", import.meta.url),
    stdio: "inherit",
    env: { ...process.env, PATH: paths.join(delimiter) },
  },
);
chmodSync(new URL("../src/engine/labyrinth/duel.wasm", import.meta.url), 0o644);
