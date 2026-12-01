# 方寸读取与写入

CLI 随方寸应用安装，优先使用 `fangcun` 或设置 → AI 接入中显示的完整命令路径。可用 `FANGCUN_PROJECT` 或全局 `--project` 指定应用目录。工作区由动态登记表决定，不把应用目录当成唯一工作区。

## 持久化格式

每本笔记是 `工作区/可选子文件夹/名称.note/note.json`。磁盘格式 `version: 1`，`pages` 为数组；每页 `blocks` 为 ID 到内容的映射，`layout` 为 `{block, col, row, w, h}` 数组。API 格式把布局合并到 `blocks` 数组内。**不要把 API 的数组格式直接写进磁盘文件。** 图片在同一本笔记的 `assets/`，Python 输出在 `.cache/`。

CLI 读取时转换成 API 形式；写入时通过现有服务的 `workspace.list` / `workspace.save`，由方寸完成 schema 校验、revision 检查、事务写入和变更通知。没有 `workspace.load` HTTP 接口，不要猜测 REST 路径。服务是本机 HTTP session + 带 cookie 的 WebSocket。

## 操作流程

以下示例使用 `fangcun`。安装入口会选择方寸的 Python 环境，不需要 Agent 自行选择解释器。索引/读取/check 不启动服务。全局选项放在子命令之前；用 `fangcun --help-json` 查看参数。

1. 用 `index` 筛选、`read` 读取唯一目标。`--page` 只返回指定页；加 `--block BLOCK_ID` 可只读指定块。用 `selectedPageId` 和 `selectedBlockId` 准备写入。

   ```sh
   fangcun read --workspace WORKSPACE_ID --note NOTE_ID --page 6 --out /tmp/fangcun-snapshot.json
   ```

`--out` 不覆盖已有文件；重复读取时换一个临时文件名，或省略 `--out` 直接读取 JSON 输出。

2. 从快照的 `plan` 字段构建编辑计划，填充 `operations`，保存到临时 JSON。不要手写或修改 `baseSha256`，不要用猜测的 ID。先完成整理内容，再执行写入。整理已有 Cell 默认用 `insert-after-block` 在原 Cell 下方插入对照版本；新粘贴的资料可以 `append-block` 追加。

   ```json
   {
     "version": 1,
     "workspaceId": "从快照复制",
     "workspaceRoot": "/实际工作区",
     "noteId": "从快照复制",
     "notePath": "笔记.note/note.json",
     "baseSha256": "从快照复制",
     "operations": [
       {"op": "insert-after-block", "pageId": "从快照复制", "afterBlockId": "原 Cell 的 ID", "block": {"type": "markdown", "source": "整理后的内容\n\n$$\nE=mc^2\n$$"}}
     ]
   }
   ```

3. 检查计划（不写入），然后执行已获用户授权的整理。目标明确时不需要额外要求用户批准每个格式调整。

   ```sh
   fangcun check /tmp/fangcun-plan.json --diff
   fangcun apply /tmp/fangcun-plan.json
   ```

4. 从返回的 `changes` 取得实际保存的 Block ID。用 `read` 回读，并按需要渲染 PNG 检查公式、表格与排版。多个 `--block` 会按原位置裁出同一张图。

   ```sh
   fangcun render --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID --block OLD_ID --block NEW_ID --sha256 SAVED_SHA256
   ```

查看 PNG 后运行 `fangcun release-preview PREVIEW_ID`；临时图一小时过期。用户需要保留图片时指定 `--out`。

单处写入用同一条命令先预检，再去掉 `--dry-run` 保存：

```sh
fangcun write --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID \
  --after BLOCK_ID --source-file draft.md --base-sha256 BASE_SHA256 --dry-run
```

追加新内容时省略 `--after`。明确替换原块时用 `--block BLOCK_ID`。所有写入均以用户指定目标为准。

## 支持的编辑

- 生成对照 Cell（整理已有内容的默认操作）：`{"op":"insert-after-block","pageId":"...","afterBlockId":"原 Cell ID","block":{"source":"整理后的内容"}}`。保留原 Cell，新增块沿用其类型、列位置和宽度；也可显式指定 `type` 与 `h`。下移发生碰撞的后续块，遇到锁定块则停止此计划，可改为本页末尾追加。
- 追加到页末：`{"op":"append-block","pageId":"...","block":{"type":"markdown","source":"..."}}`。也支持 `code`，可选 `h`；ID、全宽布局和高度由脚本生成。
- 覆盖现有块（仅限用户明确要求覆盖）：`{"op":"update-block","pageId":"...","blockId":"...","source":"..."}`。可选显式 `h`，默认保持或增高。保留其他元数据；不能编辑锁定块，也不会越过锁定块强行移动。
- 修改独立标题：`{"op":"set-page-title","pageId":"...","title":"..."}`。
- 在笔记末尾追加幻灯片：`{"op":"append-page","title":"...","blocks":[{"type":"markdown","source":"..."}]}`。

CLI 不删除或重命名笔记、不移动工作区、不执行 Python、不创建图片资源、不创建笔记。任务需要这些动作时应单独确认其范围并使用相应应用接口；不要为完成普通排版绕过 CLI直接覆盖整个工作区。

## 幻灯片布局

用 `read --page PAGE_ID` 查看全部块的 `col`、`row`、`w`、`h` 和锁定状态。坐标从 0 开始，横向共 24 列，竖向可延伸。`fangcun --help-json` 的 `layout.changes` 给出创建、放置、删除和对齐的 JSON 格式。删除只用于明确要求删除的块。

先为目标页写一个操作数组，例如：

```json
[
  {"action":"place","blockId":"LEFT","frame":{"col":0,"row":0,"w":12}},
  {"action":"place","blockId":"RIGHT","frame":{"col":12,"row":0,"w":12}},
  {"action":"align","blockIds":["LEFT","RIGHT"],"edge":"top"}
]
```

用 `layout --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID /tmp/layout.json --dry-run` 检查最终结果。用相同定位参数运行 `render --layout /tmp/layout.json --sha256 BASE_SHA256`，查看还未保存的整页排版。若出现重叠、内容溢出或图表错误，先调整计划。确认后用相同的布局文件和 `layout --base-sha256 BASE_SHA256` 保存，最后释放临时预览。指定 `h` 会固定块的显示高度。

## 服务与并发

默认检查本机 8765 / 8767 的 `/api/health`，只连接 `app=fangcun` 且 `dataDir` 与登记表一致的服务。若应用未开，CLI 可以用已有方寸环境启动临时后台服务，完成后仅停止自己启动的服务。不会关闭用户正在运行的方寸。测试可用全局 `--registry`、`--project`、重复 `--port` 指定隔离环境。

对照版本可直接在笔记中比较。正常整理沿用方寸的版本检查和事务保存机制。

`baseSha256` 保护目标笔记，服务 `revision` 防止检查之后的并发覆盖。发现笔记改变就停止该计划，重新读取并按用户范围合并；不能把校验值替换成新值然后硬套旧计划。最多一次重新合并；仍冲突就保留草稿并请用户暂停该笔记的编辑。服务回包超时代表保存结果未知，先重新读取核对，不能直接重试追加造成重复。

当前应用未提供读取其他窗口尚未保存的编辑缓冲区的接口。不要宣称技能能读到未保存输入；应用已有磁盘冲突与恢复草稿保护。出现应用冲突提示时保留草稿，通过核对合并处理，不清空 localStorage。

## 结果措辞

“已在 工作区 / 笔记 / 第 6 页 · 标题 的原 Cell 下方生成整理版，原文保留”。若实际放在页末，则明确说明。索引或读取不是切换应用 UI：不要声称打开了对应桌面标签页，除非确实通过可用的界面工具执行并验证。
