// Optional developer command. Ordinary Next builds use the committed .wasm and do not need Rust.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const app = resolve(directory, "../../../..");
const crate = resolve(directory, "../rust/rotsprite-engine");
const localCargo = join(app, ".toolchains/cargo/bin/cargo");
const local = existsSync(localCargo);
const env = {
  ...process.env,
  ...(local ? {
    CARGO_HOME: join(app, ".toolchains/cargo"),
    RUSTUP_HOME: join(app, ".toolchains/rustup"),
    PATH: `${join(app, ".toolchains/cargo/bin")}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
  } : {}),
};
const cargo = local ? localCargo : "cargo";
const manifest = ["--manifest-path", join(crate, "Cargo.toml")];
for (const args of [["test", "--locked", "--release", ...manifest], ["build", "--locked", "--release", "--target", "wasm32-unknown-unknown", ...manifest]]) {
  const result = spawnSync(cargo, args, { env, stdio: "inherit" });
  if (result.error || result.status !== 0) {
    console.error("Rust build failed. Install Rust and run `rustup target add wasm32-unknown-unknown`, then try again.", result.error?.message ?? "");
    process.exit(1);
  }
}
const destination = join(app, "public/tools/pixel-rotator/rotsprite-engine.wasm");
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(join(crate, "target/wasm32-unknown-unknown/release/rotsprite_engine.wasm"), destination);
console.log(`Updated ${destination} (${Math.round(statSync(destination).size / 1024)} KB)`);
