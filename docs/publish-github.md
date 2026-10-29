# 从受限网络发布到 GitHub

在部分网络环境（例如中国大陆的普通家庭宽带）里，`github.com:443` 直连会超时，
但 `api.github.com`、`codeload.github.com`、`ssh.github.com` 往往可达。下面是实测有效的几条路。

## 0. 先诊断，别猜

```bash
# 直连能不能拉？（最权威的判据）
git ls-remote https://github.com/git/git HEAD

# TCP 层逐个试
#   github.com:443            ← 常见的失败点
#   ssh.github.com:443        ← 常用备选
#   codeload.github.com:443
#   gitee.com:443
```

能用 `git ls-remote` 就说明 HTTPS 推拉都通，直接 `git push` 即可。

## 1. 走本地代理（Clash/V2Ray 等）

本地代理端口探测：`7890`、`7897`（Clash Verge 默认）、`10808`、`10809`、`1080`、`8080`。

```bash
# 只给 git 用，别污染全局
git config --global http.proxy  http://127.0.0.1:7897
git config --global https.proxy http://127.0.0.1:7897
# 取消
git config --global --unset http.proxy
git config --global --unset https.proxy
```

实测：直连 5s 成功、经 7897 代理 7s 成功（代理开销约 2s）。

## 2. SSH over 443（不需要代理，只要 ssh.github.com 可达）

`~/.ssh/config`：

```
Host github.com
  HostName ssh.github.com
  Port 443
  User git
  IdentityFile ~/.ssh/id_ed25519
```

```bash
ssh-keygen -t ed25519 -C "you@example.com"     # 一路回车
# 把 ~/.ssh/id_ed25519.pub 贴到 GitHub → Settings → SSH and GPG keys
ssh -T git@github.com                          # 期望：Hi <user>! You've successfully authenticated...
git remote add origin git@github.com:<you>/<repo>.git
```

实测：`ssh -p 443 git@ssh.github.com` 能完成握手并返回
`Permission denied (publickey)`（= 隧道通、只缺 key）。

## 3. Gitee 中转

`gitee.com` 通常直连可用：

```bash
git remote add gitee git@gitee.com:<you>/<repo>.git
git push gitee main
```

然后在 Gitee 仓库设置里用"强制同步"到 GitHub（需先在 Gitee 绑定 GitHub 账号）。

## 4. 常见误判：`SEC_E_NO_CREDENTIALS`

```
fatal: unable to access 'https://github.com/...':
schannel: AcquireCredentialsHandle failed: SEC_E_NO_CREDENTIALS (0x8009030e)
```

这**不是**网络问题，而是进程拿不到 Windows 的 TLS 凭据句柄——在受限沙箱/受限令牌里跑
`git`/`curl` 时会出现。用 Node 的 `fetch`（自带 TLS 栈）能通、而 `git` 不能通，就是这个症状。
在你自己的普通终端里不会遇到；如果是 Agent 环境，需要以更高权限运行 git。

## 5. 发布前自查

```bash
grep -rniE "password|passwd|token|学号|身份证|cookie" . --exclude-dir=node_modules --exclude-dir=.git
git status --short          # 确认没有 .tmp / *.png / answers*.json 被暂存
```
