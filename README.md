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

## 维护者发布

在 GitHub Actions 打开 **Desktop installers → Run workflow**。默认只构建并验证，选择 main 并勾选 Publish 才会发版。也可以推送与 `app/src-tauri/tauri.conf.json` 版本一致的 `vX.Y.Z` 标签触发发布。发布新版本前同步更新桌面版本与 Cargo 包版本。

CI 在三个原生环境中分别打包，然后在新的运行器中安装成品，使用应用启动的本地服务创建、保存和重开中文笔记，在持久内核中计算、绘图并读取图片。三个系统全部通过后，工作流才会发布安装包和校验和。
