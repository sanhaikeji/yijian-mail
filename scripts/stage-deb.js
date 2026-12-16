import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const version = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
).version;
const targetBase =
  process.env.CARGO_TARGET_DIR != null && String(process.env.CARGO_TARGET_DIR).trim()
    ? path.resolve(String(process.env.CARGO_TARGET_DIR).trim())
    : path.join(root, "src-tauri/target");
const profile = process.env.YIJIAN_CARGO_PROFILE || "release-small";
const bundleDir = path.join(targetBase, profile, "bundle/deb");
const outDir = path.join(root, "releases");
const legacySuffix = String(process.env.DEB_LEGACY_SUFFIX || "").trim();
const outName = `yijian-mail_${version}_amd64${legacySuffix}.deb`;

if (!fs.existsSync(bundleDir)) {
  console.error("未找到打包目录，请先完成 tauri build");
  process.exit(1);
}

const debs = fs.readdirSync(bundleDir).filter((f) => f.endsWith(".deb"));
if (!debs.length) {
  console.error("bundle/deb 下没有 .deb 文件");
  process.exit(1);
}

const preferred = debs.find((f) => f === outName) || debs.find((f) => f.includes(`_${version}_`));
const chosen = preferred || debs.sort((a, b) => {
  const ta = fs.statSync(path.join(bundleDir, a)).mtimeMs;
  const tb = fs.statSync(path.join(bundleDir, b)).mtimeMs;
  return tb - ta;
})[0];

fs.mkdirSync(outDir, { recursive: true });
const src = path.join(bundleDir, chosen);
const dest = path.join(outDir, outName);
fs.copyFileSync(src, dest);
console.log(`已复制到 ${path.relative(root, dest)}（来源 ${chosen}）`);