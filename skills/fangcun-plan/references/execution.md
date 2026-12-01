# 方寸 CLI 执行与核验

## 定位

用 `fangcun index "关键词"` 搜工作区。可用 `--workspace` 限定搜索。CLI 找不到时，可从方寸「设置 → AI 接入」取得命令路径。用 `fangcun --help-json` 查看命令。下文的 ID、路径和版本号须替换为实际值。

```sh
fangcun read --workspace WORKSPACE_ID --note NOTE_ID
fangcun read --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID
```

使用 CLI 返回的稳定 ID。新建整本笔记时，CLI 可以向已有笔记写页，笔记本身须通过方寸界面创建。若有可用的界面工具，按获确认的名称和工作区创建后重新查找。否则请用户创建空笔记，同时继续准备正文和布局。

## 制作可打开的线框 Demo

1. 在明确的工作区通过方寸界面新建 Demo 笔记。CLI 可以向已有笔记加页。当前环境无法操作新建界面时，请用户提供空 Demo 笔记，同时在对话中给出框格草图和各块用途。用户也可以指定已有的草稿笔记作为容器。
2. 用 `read` 取得 Demo 笔记的 `plan`。用 `append-page` 创建带标签的占位块，页名写为「A · 单栏线框」或其他能说明版式的名字。若界面已经新建了一张空白页，可用该页作为 A，改标题并用 `layout` 的 `create` 操作直接放置带 `source` 的占位块。
3. 用实际页和块 ID 设置框格。需要体现块的视觉占比时给出适当的 `h`。先运行 `layout --dry-run`，再提交布局。使用 `render` 检查边界和留白。若给用户附预览图，先让用户有机会查看。预览文件也可以存到用户指定的交付位置。
4. 成稿写进已选 Demo 页时，从新快照生成编辑计划，以 `update-block` 逐块替换占位文本。若正文需要扩高，先在同一计划里用 `layout-blocks` 调整各块的位置和高度，再写入正文。用 `check --diff` 检查重叠、最终坐标和新标题。需要 Markdown 以外的块类型时，用 `layout-blocks` 在同一计划里替换该占位块，保留它的网格位置。成稿另存时保留 Demo，方便比较。

## 写入与排版

- 单次追加可用 `write --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID --source-file draft.md --base-sha256 SHA256 --dry-run`，核对后去掉 `--dry-run`。同一页的更新可用 `--after BLOCK_ID` 插入对照版。明确确认覆盖时用 `--block BLOCK_ID`。
- 多页改动使用 `read` 返回的 `plan` 对象。把已确认的操作放进 `operations`，用 `check plan.json --diff` 检查，再用 `apply plan.json` 保存。新增页使用 `{"op":"append-page","title":"页标题","blocks":[{"type":"markdown","source":"正文"}]}`。只追加的页面可以一次提交。
- 方寸每页宽 24 列。双栏只在同一行有直接阅读关系时使用，可让两块分别从第 0 和第 12 列开始、各宽 12 列，下一组从两块较低的底边之后开始。坐标与尺寸通过 `layout` 修改。布局文件是操作数组，例如 `[{"action":"place","blockId":"BLOCK_ID","frame":{"col":0,"row":0,"w":12}}]`。同一组相互影响的块应放进同一次预检。
- 新页先写入，再从 `apply` 结果或重新读取取得实际页和 Block ID，以及新的 `baseSha256`。先用 `layout --dry-run` 核对，再用 `render --layout` 预览并提交布局。若第二步失败，回读并完成可修复的布局。仍有缺项时汇报已经保存的页面和待完成的部分。
- 版本冲突时回读并核对批准范围。保存结果不明时先检查是否已经写入，避免重复追加。
- 文章正文用 Markdown，行内公式用 `$...$`，块公式用独立行的 `$$`。页面已有标题时直接从正文开始。连续推导放在一起。静态流程图可用 Mermaid。

## 交互与验收

- 交互图可用方寸原生 Python Block 输出 Plotly，例如可旋转的三维曲线或可切换系列的对比图。使用已有数据或明确标注的演示数据，说明读者能操作什么。若提案包括可直接使用的交互，先在界面核验所需运行环境和数据，再承诺该形态。
- CLI 可写入 Python Block。图形输出由方寸中实际运行该 Block 生成。用户已确认运行且有可用界面时，在方寸里运行相关块并验证交互。只能写入代码时，明确交付为待运行的 Block。
- 回读保存后的页。用 `render --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID` 检查公式、表格和版面。可重复传 `--block BLOCK_ID` 检查指定区域。检查结束用 `release-preview PREVIEW_ID` 释放临时图。PNG 可核对视觉效果，实际交互在方寸界面验证。
