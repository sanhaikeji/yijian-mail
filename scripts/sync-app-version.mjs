import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
).version;

const appVersionPath = path.join(root, "public", "app-version.json");
fs.mkdirSync(path.dirname(appVersionPath), { recursive: true });
fs.writeFileSync(appVersionPath, JSON.stringify({ version }, null, 2) + "\n");
console.log(`app-version.json → ${version}`);

const cargoPath = path.join(root, "src-tauri", "Cargo.toml");
let cargo = fs.readFileSync(cargoPath, "utf8");
const cargoNext = cargo.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`);
if (cargoNext === cargo) {
  console.warn("Cargo.toml: version line not updated");
} else {
  fs.writeFileSync(cargoPath, cargoNext);
  console.log(`Cargo.toml → ${version}`);
}

const tauriPath = path.join(root, "src-tauri", "tauri.conf.json");
const tauri = JSON.parse(fs.readFileSync(tauriPath, "utf8"));
if (tauri.version !== version) {
  tauri.version = version;
  fs.writeFileSync(tauriPath, JSON.stringify(tauri, null, 2) + "\n");
  console.log(`tauri.conf.json → ${version}`);
} else {
  console.log(`tauri.conf.json already ${version}`);
}
