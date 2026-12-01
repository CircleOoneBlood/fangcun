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

## 笔记共享

1. **创建一本。** 打开自己的工作区，点左侧「笔记共享」。当前用户名会显示在窗口里。点「新建共享笔记本」，起一个名字，例如「周末读书会」。默认私密；如果选择公开，其他人就能阅读你分享的内容。
2. **分享笔记。** 勾选想放进共享笔记本的本机笔记，查看修改，再点「分享笔记」。名字、内页、Block 和引用的本地图片会一起分享。创建空本或勾选笔记时，你的内容仍留在本机。
3. **让别人加入。** 复制加入链接发给对方。私密笔记本先由有管理权限的人邀请对方的账号，对方接受邀请后，在自己的方寸里打开「笔记共享」，粘贴链接加入。勾选想读的笔记，点「获取更新」，它们会出现在本机的「共享笔记」文件夹里。
4. **看两个人改了哪里。** 点笔记标题，按页展开具体 Block。你改正文、对方改图片，可以把两处修改都保留；如果同一段被两人改过，逐项选择想保留的版本，再分享或获取更新。

![在共享笔记本里查看和选择笔记的修改](docs/course-sync.png)

**在自己的电脑上**，已登录的账号可以直接使用；首次登录时按方寸的提示在 GitHub 网页完成授权。**在同一台电脑上换人**，点当前的 @用户名，选择已登录的账号，或点「登录其他账号」。每人使用自己的登录。账号授权和远程存储由 GitHub 提供。

## 维护者发布

在 GitHub Actions 打开 **Desktop installers → Run workflow**。默认只构建并验证，选择 main 并勾选 Publish 才会发版。也可以推送与 `app/src-tauri/tauri.conf.json` 版本一致的 `vX.Y.Z` 标签触发发布。发布新版本前同步更新桌面版本与 Cargo 包版本。

CI 在三个原生环境中分别打包，然后在新的运行器中安装成品，使用应用启动的本地服务创建、保存和重开中文笔记，在持久内核中计算、绘图并读取图片。三个系统全部通过后，工作流才会发布安装包和校验和。
