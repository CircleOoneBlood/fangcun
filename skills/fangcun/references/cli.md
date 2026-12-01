# 方寸 CLI 快速参考

先用 `fangcun --help-json` 核对本机版本支持的参数。全局选项如 `--registry` 放在子命令前。下方的 ID、关键词和文件名须替换为实际值。

| 命令 | 用途 |
| --- | --- |
| `index "关键词"` | 按标题或正文查找工作区、笔记与页，返回候选和 ID。 |
| `read --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID` | 读取目标页，并取得当前版本和编辑计划。加 `--block BLOCK_ID` 可只读一块。 |
| `check plan.json --diff` | 检查计划的版本、目标和布局，查看预计改动。 |
| `apply plan.json` | 保存一份已检查的多步编辑计划。 |
| `write --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID --source-file draft.md --base-sha256 SHA256 --dry-run` | 预检单次写入。省略 `--dry-run` 即保存。可用 `--after` 插入、`--block` 更新，或单独使用 `--title` 修改页标题。 |
| `layout --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID layout.json --dry-run` | 预检布局 JSON 里的坐标和尺寸。提交时提供当前 `--base-sha256`。 |
| `render --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID` | 渲染整页 PNG。可重复传 `--block` 选择多块。用 `--out` 指定保存位置。 |
| `release-preview PREVIEW_ID` | 清理临时预览。ID 来自 `render` 的输出。 |

定位目标时优先使用 `index` 或 `read` 返回的 ID。同名候选难以区分时，先向用户确认。编辑计划从 `read` 返回的 `plan` 开始填入操作。若版本变化，重新读取后再调整计划。保存后回读确认。

新建整本笔记和运行 Python Block 通过方寸界面完成。CLI 可在已有笔记中增加页和代码块。PNG 可检查版面，交互图的旋转、缩放和切换系列可在界面验收。
