/**
 * 从 docs/branding/icon-source.jpg 生成 public/app-icon.png、部分 Tauri 图标与 NSIS 位图。
 * 首次由设计稿导出后执行；日常发版若仅改矢量可改用 `npx tauri icon src-tauri/icons/icon.png`。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "docs", "branding", "icon-source.jpg");

if (!fs.existsSync(source)) {
  console.error("缺少", source, "请将主图标原稿放到该路径后重试。");
  process.exit(1);
}

const py = `
from PIL import Image
from pathlib import Path
root = Path(${JSON.stringify(root)})
src = Path(${JSON.stringify(source)})
img = Image.open(src).convert("RGBA")
w,h = img.size
s = min(w,h)
img = img.crop(((w-s)//2, (h-s)//2, (w+s)//2, (h+s)//2))
img.resize((512,512), Image.Resampling.LANCZOS).save(root/"public"/"app-icon.png", "PNG")
icons = root/"src-tauri"/"icons"
img1024 = img.resize((1024,1024), Image.Resampling.LANCZOS)
img1024.save(icons/"icon.png", "PNG")
for sz in (32,64,128):
    img.resize((sz,sz), Image.Resampling.LANCZOS).save(icons/f"{sz}x{sz}.png", "PNG")
img.resize((256,256), Image.Resampling.LANCZOS).save(icons/"128x128@2x.png", "PNG")
ico_sizes = [(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)]
imgs = [img.resize(s, Image.Resampling.LANCZOS) for s in ico_sizes]
imgs[0].save(icons/"icon.ico", format="ICO", sizes=ico_sizes)
print("icons ok")
`;
const r = spawnSync("python3", ["-c", py], { stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);

spawnSync("npx", ["tauri", "icon", "src-tauri/icons/icon.png"], {
  cwd: root,
  stdio: "inherit",
});