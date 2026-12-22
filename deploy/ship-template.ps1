# 一键上线模板：复制成仓库根目录的 ship.ps1（已在 .gitignore 里，不会提交），
# 把下面两行改成你原来 ship.ps1 里的服务器和钥匙，然后照旧运行：
#   powershell -NoProfile -ExecutionPolicy Bypass -File ./ship.ps1 "说明"
# 做的事：提交 → 推 main → 让服务器马上部署 → 只看英文字段判断成没成功。
param([string]$Message = "update")

$Server = "root@你的服务器"            # 改成原来的 用户@地址
$Key    = "$HOME\.ssh\你的钥匙"        # 改成原来的钥匙路径；不用钥匙就留空 ""

# 中文乱码的根源：PowerShell 默认按系统 GBK 读 ssh/git 的输出。统一成 UTF-8。
chcp 65001 > $null
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
[Console]::InputEncoding = $utf8
$OutputEncoding = $utf8

function Run([string]$what, [scriptblock]$cmd) {
  & $cmd
  if ($LASTEXITCODE -ne 0) { Write-Host "失败：$what（退出码 $LASTEXITCODE）" -ForegroundColor Red; exit 1 }
}

$sshArgs = @("-o", "BatchMode=yes")
if ($Key) { $sshArgs += @("-i", $Key) }

# 1. 提交并推送
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) { Run "提交" { git commit -m $Message } }
Run "推送" { git push origin main }
$sha = (git rev-parse HEAD).Trim()
Write-Host "已推送 $($sha.Substring(0,7))，等 GitHub 打包、服务器换上（一般几分钟，最多等 15 分钟）..."

# 2. 服务器上每 20 秒跑一次部署，直到换上这个提交、部署失败或等满 15 分钟，再只输出英文字段（远端命令里别用双引号，Windows PowerShell 5 传参会吃掉）
$remote = @'
export LANG=C.UTF-8
for i in $(seq 45); do
systemctl start renju-update.service || break
[ $(git -c safe.directory=/opt/renju-online -C /opt/renju-online rev-parse HEAD) = __SHA__ ] && break
sleep 20
done
echo RESULT=$(systemctl show -p Result --value renju-update.service)
echo HEAD=$(git -c safe.directory=/opt/renju-online -C /opt/renju-online rev-parse HEAD)
echo APP=$(systemctl is-active renju-online)
'@
$out = & ssh @sshArgs $Server ($remote -replace "`r", "" -replace "__SHA__", $sha)
$sshCode = $LASTEXITCODE
$f = @{}
foreach ($line in $out) { if ($line -match '^(RESULT|HEAD|APP)=(.*)$') { $f[$matches[1]] = $matches[2].Trim() } }

# 3. 判断：ssh 正常 + 部署服务 success + 服务器代码就是刚推的提交 + 服务在跑
if ($sshCode -eq 0 -and $f.RESULT -eq "success" -and $f.HEAD -eq $sha -and $f.APP -eq "active") {
  Write-Host "上线成功：服务器已是 $($sha.Substring(0,7))，服务在运行。" -ForegroundColor Green
  exit 0
}
Write-Host "上线没成功：ssh=$sshCode RESULT=$($f.RESULT) HEAD=$($f.HEAD) APP=$($f.APP)" -ForegroundColor Red
Write-Host "最近的部署日志："
& ssh @sshArgs $Server "LANG=C.UTF-8 journalctl -u renju-update -n 40 --no-pager -o cat"
exit 1
