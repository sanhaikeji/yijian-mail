import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const version = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
).version;
const bundleDir = path.join(
  root,
  "src-tauri/target/release/bundle/deb",
);
const outDir = path.join(root, "releases");
const outName = `yijian-mail_${version}_amd64.deb`;

if (!fs.existsSync(bundleDir)) {
  console.error("未找到打包目录，请先完成 tauri build");
  process.exit(1);
}

const debs = fs.readdirSync(bundleDir).filter((f) => f.endsWith(".deb"));
if (!debs.length) {
  console.error("bundle/deb 下没有 .deb 文件");
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const src = path.join(bundleDir, debs[0]);
const dest = path.join(outDir, outName);
fs.copyFileSync(src, dest);
console.log(`已复制到 ${path.relative(root, dest)}`);