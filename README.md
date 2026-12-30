# Free Worker

把小任务交给本机已有的模型客户端，主助手负责检查结果。包含 Codex 技能、命令行工具 `fr` 和可选的分流提醒。无运行时 npm 库依赖。

[下载 Free Worker ZIP](https://github.com/zlqcoder/free-worker/releases/latest/download/free-worker.zip)

## 手动添加到 Codex

1. 准备 [Node.js](https://nodejs.org/) 20 或更高版本和已配置的 OpenCode。用 `node -v` 和 `opencode --version` 检查。模型账号与额度由使用者自行准备。
2. 解压 ZIP，把含有 **SKILL.md 和 router** 的整个 **free-worker** 文件夹复制到下方位置。不要只复制 SKILL.md，也不要多套一层目录。
   - Windows 在资源管理器地址栏输入 `%USERPROFILE%\.codex\skills`。
   - macOS / Linux 使用 `~/.codex/skills`。
   - 如果设置了 CODEX_HOME，使用该目录下的 `skills`。目录不存在时手动创建，已有同名技能时先备份。
3. 重新打开 Codex，在可信的公开示例项目里说“用 free-worker 只读分析这个项目的目录结构”。

不需要运行安装脚本或改 PATH。若从 GitHub 的 Code 菜单下载，请把包含 SKILL.md 的目录改名为 `free-worker`。

## 可选检查

在含有 SKILL.md 的目录打开终端。前两条命令只检查本地，第三条会向服务商发出请求。

```sh
node router/fr.mjs doctor
node router/fr.mjs status
node router/fr.mjs test --ds
```

`doctor` 查找启用的客户端，`ready` 只表示本地未冷却。模型名称和免费额度随服务商变化，使用前请核实费用。默认仅启用 OpenCode 的 DeepSeek 和 MiMo 两条带 free 标识的示例路由。CodeBuddy 和 AMD 路由需自行配置后启用。

## 使用与配置

- 在技能目录运行 `node router/fr.mjs --help` 查看参数。帮助中的 fr 指 `node router/fr.mjs`。例如 `node router/fr.mjs --readonly --cwd "../demo" "概括这个示例的模块职责"`。
- 需要项目自动分流时，先阅读 AGENTS.example.md，再将适用条款追加到可信项目的 AGENTS.md。重新打开会话，临时停用可说“这次不要分流”。可选提醒脚本在 router/hook-trigger.mjs，默认不启用。
- 在 router/config.json 调整路由和优先级。默认限流冷却 15 分钟，临时错误 3 分钟，日额度类错误到当天结束。切换路由可能重复提交任务，写操作请用可回滚的副本。
- 移除时删除手动复制的技能目录和自己添加的项目规则即可。旧版 v1.0.0 用户请先备份自定义配置，并用旧版自带的卸载工具移除旧版，避免同名技能冲突。

## 隐私

- 客户端继承当前环境，可能读取工作区、调用工具、改文件或把内容传给多个服务商。只在可信的非敏感目录使用。`--readonly` 仅添加提示词。不要发送密钥、隐私数据或未经许可的代码。错误摘要可能保存在本机 state.json，请勿分享。

## 许可

MIT。
