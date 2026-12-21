param(
  [Parameter(Mandatory=$true)][string]$Version,
  [Parameter(Mandatory=$true)][string]$ExePath,
  [string]$NotesFile = ""
)

$ErrorActionPreference = "Stop"
$env:Path = "D:\code\BuildTools\git\cmd;D:\code\BuildTools\gh\bin;$env:Path"

$tag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
if (-not (Test-Path $ExePath)) {
  throw "找不到要上传的 exe 文件：$ExePath"
}

Write-Host ">>> 推送最新源码到 GitHub..." -ForegroundColor Cyan
git add -A
$diff = git status --porcelain
if ($diff) {
  git commit -m "release: $tag"
}
git push -u origin main

Write-Host ">>> 发布 GitHub Release $tag 并上传附件..." -ForegroundColor Cyan
if ($NotesFile -and (Test-Path $NotesFile)) {
  gh release create $tag $ExePath --title "不准时阅读 $tag" --notes-file $NotesFile --latest
} else {
  gh release create $tag $ExePath --title "不准时阅读 $tag" --notes "不准时阅读 $tag 便携单文件更新包。" --latest
}
Write-Host ">>> 发布完成！朋友在软件里点「关于 -> 检查更新」即可一键升级。" -ForegroundColor Green
