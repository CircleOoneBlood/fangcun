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

## 与同学共享课程笔记

1. 一位同学在 GitHub 新建课程仓库，按需设为私有，并邀请要上传的同学作为协作者。每人用自己的 GitHub 账号。
2. 在方寸打开本地工作区，点左侧的 **课程同步**，填入课程仓库的网址。公开仓库可以直接拉取。仓库所有者或课程组织的成员可使用细粒度个人访问令牌，限定到课程仓库，拉取选择 **Contents · Read**，上传选择 **Contents · Read and write**。令牌仅保存在当前应用会话，重启后可在「连接设置」中重新填写。[GitHub 令牌设置](https://github.com/settings/personal-access-tokens/new)
3. 勾选要同步的笔记，点笔记标题预览差异。按页展开 Block，可比较正文、代码、图片、顺序和布局。点击「拉取更新」会合并到本机，首次拉取的新笔记放在「课程共享」文件夹。「上传更改」会合并所选笔记，并提交到仓库默认分支。仓库需允许协作者直接提交到该分支。
4. 同学分别改两个 Block，两处修改都会保留。同一段正文发生冲突时，逐项选「本机」或「仓库」后再执行同步。如果预览后又有人提交，刷新对比即可看到新的差异。

![在课程同步里查看同一段正文的两份修改，逐项选择保留的版本](docs/course-sync.png)

**受邀同学的令牌。** 个人仓库的受邀协作者、课程组织的外部协作者受 GitHub 细粒度令牌限制。接受仓库邀请后，在方寸连接表单展开「受邀协作者的令牌」；仓库策略允许时，用自己的 classic 令牌，公开仓库选择 `public_repo`，私有仓库选择 `repo`。各自设置有效期，使用自己的令牌。[GitHub 对协作者令牌的说明](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#fine-grained-personal-access-tokens-limitations)

只有勾选的笔记正文、布局及其引用的本地图片参与共享。取消勾选会停止后续同步，已上传版本仍可在 GitHub 查看。课程内容保存在仓库的 `.fangcun/notes/`，现有课程文件可以继续使用。拉取的 Python 代码由读者点击运行，运行输出、个人标签页和回收站保存在各自电脑上。

## 维护者发布

在 GitHub Actions 打开 **Desktop installers → Run workflow**。默认只构建并验证，选择 main 并勾选 Publish 才会发版。也可以推送与 `app/src-tauri/tauri.conf.json` 版本一致的 `vX.Y.Z` 标签触发发布。发布新版本前同步更新桌面版本与 Cargo 包版本。

CI 在三个原生环境中分别打包，然后在新的运行器中安装成品，使用应用启动的本地服务创建、保存和重开中文笔记，在持久内核中计算、绘图并读取图片。三个系统全部通过后，工作流才会发布安装包和校验和。
