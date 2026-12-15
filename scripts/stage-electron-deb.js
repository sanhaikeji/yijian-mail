import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const version = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
).version;
const suffix = String(process.env.DEB_LEGACY_SUFFIX || "_focal").trim() || "_focal";
const outName = `yijian-mail_${version}_amd64${suffix}.deb`;
const releaseDir = path.join(root, "release");
const outDir = path.join(root, "releases");

if (!fs.existsSync(releaseDir)) {
  console.error("未找到 release/，请先完成 electron-builder");
  process.exit(1);
}

const debs = fs
  .readdirSync(releaseDir)
  .filter((f) => f.endsWith(".deb"));
if (!debs.length) {
  console.error("release/ 下没有 .deb");
  process.exit(1);
}

const preferred = debs.find((f) => f === outName) || debs.find((f) => f.includes("_focal"));
const chosen =
  preferred ||
  debs.sort((a, b) => {
    const ta = fs.statSync(path.join(releaseDir, a)).mtimeMs;
    const tb = fs.statSync(path.join(releaseDir, b)).mtimeMs;
    return tb - ta;
  })[0];

fs.mkdirSync(outDir, { recursive: true });
const dest = path.join(outDir, outName);
fs.copyFileSync(path.join(releaseDir, chosen), dest);
console.log(`已复制到 ${path.relative(root, dest)}（来源 release/${chosen}）`);