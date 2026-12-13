# Release 说明与发版检查

每个对外版本在此目录放置 `X.Y.Z.md`，作为 GitHub Release **正文**（中文）。

## 发版流程

1. 更新 `CHANGELOG.md` 与本目录 `X.Y.Z.md`
2. 打 tag 并推送：`bash scripts/push-remotes.sh vX.Y.Z`
3. `publish-github-release.sh` 会构建 deb、创建/更新 Release、上传附件
4. 自动运行 `verify-github-release.sh`（deb + exe + 中文说明）

## 补写历史 Release 正文

已发过 tag、但正文仍是自动 changelog 时：

```bash
bash scripts/patch-github-release-body.sh 1.2.21
```

## 仅检查某个 Release

```bash
bash scripts/verify-github-release.sh v1.2.25
```