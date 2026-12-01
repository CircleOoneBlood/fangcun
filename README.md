# 方寸 Fangcun

方寸是本地桌面笔记应用。每本笔记可以有多页，页内用 Block 编排 Markdown、LaTeX、图片和 Python。一本笔记内的 Python Block 可共享变量，数学计算和绘图在自己的电脑上运行。

## 下载安装

打开 [GitHub Releases](https://github.com/CircleOoneBlood/fangcun/releases/latest)，在 Assets 中选择适合电脑的安装包。

| 系统（x86-64） | 安装包文件名结尾 | 安装方式 |
| --- | --- | --- |
| Windows 11 | `windows-x64.exe` | 双击安装，在开始菜单打开 Fangcun。系统缺少 WebView2 时，安装程序会负责安装。 |
| Ubuntu 22.04 | `ubuntu-22.04-amd64.deb` | 在下载目录执行 `sudo apt install ./Fangcun-*-ubuntu-22.04-amd64.deb`。 |
| Ubuntu 24.04 | `ubuntu-24.04-amd64.deb` | 在下载目录执行 `sudo apt install ./Fangcun-*-ubuntu-24.04-amd64.deb`。 |

Ubuntu 首次安装系统库时可能需要联网。Windows 安装包当前未做代码签名。各包的 SHA-256 可与同一 Release 的 `SHA256SUMS` 核对。

初次打开时选择目录创建工作区，再新建笔记和 Python Block。输入下面两行并点击运行，结果应为 `42`。安装包自带 Python、Jupyter 内核、NumPy、Matplotlib 和 Plotly。

```python
import numpy as np
print(np.arange(7).sum() * 2)
```

工作区保存在自己选择的目录。每本笔记的 `.note/` 文件夹保存正文、布局和图片；「设置 → 文件」可以导出笔记。

## 用 GitHub 同步笔记

每个工作区可以连接一个 GitHub 仓库。你可以用私有仓库在自己的电脑之间同步，也可以邀请协作者共用一个仓库。先在 GitHub 准备好目标仓库。

1. 打开方寸工作区，点击左侧 **GitHub 同步**。这台电脑已登录 GitHub CLI 时，方寸会显示当前的 GitHub 用户名。首次使用可点 **登录 GitHub**，在 GitHub 网页上核对方寸显示的一次性验证码并授权，然后回到方寸。安装包自带官方 GitHub CLI。[GitHub 登录方式](https://cli.github.com/manual/gh_auth_login)
2. 从列表选择要连接的仓库，也可以粘贴它的 GitHub 网址。核对账号和仓库名后点击 **连接仓库**。账号需要写入权限，仓库的默认分支也需要允许直接提交，才能上传。只拉取公开仓库还可以使用「其他连接方式」里的匿名访问。
3. 勾选想共享的笔记。点笔记标题，按页查看每个 Block 的正文、代码、图片或布局变化。**上传更改**会合并所选笔记并提交到 GitHub；**拉取更新**会把仓库里的更改合并到本机。首次拉取的新笔记放在「共享笔记」文件夹。
4. 两人编辑不同 Block 时，两份改动可以一起保留。同一段内容出现冲突时，逐项选择「本机」或「仓库」，再上传或拉取。预览后仓库又有新提交时，点击「刷新对比」查看最新内容。

![GitHub 同步中同一段正文的两份修改和版本选择](docs/course-sync.png)

GitHub 登录由本机的 GitHub CLI 管理，工作区记录关联的仓库和账号名。如果你更换了 GitHub 账号，在「连接设置」里重新核对身份。需要使用个人访问令牌时，可在「其他连接方式」里填写，手填的令牌只在当前方寸会话中使用。

仓库的 `.fangcun/notes/` 目录保存已选笔记和引用的本地图片。取消勾选会停止后续同步，已上传的历史版本仍可在 GitHub 查看。笔记里的 Python 代码由读者点击运行，运行输出、个人标签页和回收站留在自己的电脑上。

## 维护者发布

在 GitHub Actions 打开 **Desktop installers → Run workflow**。默认只构建并验证，选择 main 并勾选 Publish 才会发版。也可以推送与 `app/src-tauri/tauri.conf.json` 版本一致的 `vX.Y.Z` 标签触发发布。发布新版本前同步更新桌面版本与 Cargo 包版本。

CI 在三个原生环境中分别打包，然后在新的运行器中安装成品，使用应用启动的本地服务创建、保存和重开中文笔记，在持久内核中计算、绘图并读取图片。三个系统全部通过后，工作流才会发布安装包和校验和。
