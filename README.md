# Free Worker

把小任务交给本机已有的模型客户端，主助手负责检查结果。包含 Codex 技能、命令行工具 `fr` 和可选的分流提醒。无运行时 npm 库依赖。

[下载 v1.0.0 安装包](https://github.com/zlqcoder/free-worker/releases/download/v1.0.0/free-worker-v1.0.0.zip)

## 安装

1. 准备 [Node.js](https://nodejs.org/) 20 或更高版本和可用的 OpenCode 客户端。先在终端确认 `node -v`、`opencode --version`。Windows 可使用提供 opencode.exe 的发行版或本机已验证布局的 @opencode/cli。客户端由本人安装、登录并确认额度，安装包不附账号或密钥。
2. 解压整个文件夹。Windows 双击 **install.cmd**。macOS / Linux 在解压目录执行 `sh install.sh`。无需管理员权限。安装器只安装 Free Worker 和技能，缺少前置软件时会给出提示。
3. 重新打开终端和 Codex。在空目录运行以下命令。前两条只检查本地，第三条会向服务商发出测试请求。

```sh
fr doctor
fr status
fr test --ds
```

`doctor` 查找启用的客户端，`ready` 只表示本地未冷却。模型名称和免费额度随服务商变化，使用前请核实费用。默认仅启用 OpenCode 的 DeepSeek 和 MiMo 两条带 free 标识的示例路由。CodeBuddy 和 AMD 路由需自行配置后启用。

## 使用

```sh
fr --readonly --cwd "./src" "概括模块职责，只读，不要修改文件"
fr --ds "给出一个日期格式化函数示例"
fr --cwd "./demo" --prompt-file "./task.txt"
fr reset
```

默认按配置顺序尝试，限流冷却 15 分钟，临时错误 3 分钟，日额度类错误到本地当天结束。全部冷却时可能重试非日限额路线。用 `fr --help` 查看指定模型、超时和 JSON 输出选项。切换路由可能重复提交任务，写操作请用可回滚的工作副本。

## 在 Codex 中分流

安装后可直接说“用 free-worker 只读分析这个公开示例目录”。若要在某个可信项目自动分流，将 **AGENTS.example.md** 的内容追加到该项目的 AGENTS.md，重开会话。不要覆盖已有规则。是否执行技能取决于宿主和模型。临时停用可说“这次不要分流”。

可选提醒脚本位于用户目录的 `.free-worker/hook-trigger.mjs`。若宿主支持 UserPromptSubmit，可把 `node "<用户目录绝对路径>/.free-worker/hook-trigger.mjs" --client codex` 作为命令追加。它从标准输入读取 JSON 并输出提醒，不调用模型。安装器不会改动既有 hooks 或 AGENTS.md。

## 文件与隐私

- 配置位于 `~/.free-worker/config.json`，修改 enabled、model 或 routes 的顺序即可调整。Windows 的 ~ 指用户主目录。技能位于 `$CODEX_HOME/skills/free-worker`，默认在 `~/.codex/skills/free-worker`。
- Windows 将 `~/.free-worker/bin` 加入用户 PATH，macOS / Linux 使用 `~/.local/bin`。若找不到 fr，请重启宿主并检查 PATH。若已有同名命令，用 `where.exe fr` 或 `type -a fr` 排查，避免调用其他版本。
- 客户端继承当前环境，可能读取工作区、调用工具、改文件或把内容传给多个服务商。只在可信的非敏感目录使用。`--readonly` 仅添加提示词。不要发送密钥、隐私数据或未经许可的代码。错误摘要可能保存在本机 state.json，请勿分享。
- 重装保留配置，遇到已有同名技能或被手工编辑的托管文件会停止。Windows 双击 **uninstall.cmd**，其他系统用 `sh uninstall.sh`。卸载保留修改过的文件及运行记录。手动添加的项目规则和提醒需自行移除。
- 开发自检使用 `node test.mjs`，仅写临时目录。Windows 已做隔离验证，其他平台建议先自检。

## 许可

MIT。
