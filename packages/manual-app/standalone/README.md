# Woody 手册

从产品代码写 Word 用户手册的 Windows 小程序。选好代码文件夹，连上自己的模型，它会按模块逐条查代码、写正文、复核，最后生成 Word。

- **只写真正编译进去的软件功能**，每个答案都要有代码里的位置作依据；代码本身不会出现在手册里。
- **需求列表可有可无。** 有列表时和代码对照，不一致的以代码为准，写完后告诉你去看哪些地方。
- **能看到过程：** 现在写哪一章、正在看哪段代码、查到了什么、还剩哪些任务。
- 可以换成自己公司的 Word 模板、格式和内容清单，也能导出一份给同事用。

**第一次用请看 [使用手册（PDF）](docs/Woody手册使用手册.pdf)，** 有截图，从连接模型一直讲到拿到 Word。

设计说明见 [手册软件](docs/prds/workspaces/manual-app.md) 和 [用户手册怎么生成](docs/prds/workspaces/user-manual.md)。

## 使用

解压免安装包，双击 `WoodyManual.exe`，在“设置”里填好模型，再新建项目。每一步怎么做见 [使用手册](docs/Woody手册使用手册.pdf)。项目、设置和密钥在 `%APPDATA%\WoodyManual`，不在程序文件夹里。

## 开发

需要 Windows x64、[Bun](https://bun.sh) 和 Node.js 22～24。

```bash
bun install
bun run start-manual    # 运行开发版；第一次会下载 AionCore
bun run test
bun run typecheck
bun run build-manual    # 免安装包，在 out-manual/portable/
```

| 位置                                                      | 内容                             |
| --------------------------------------------------------- | -------------------------------- |
| `packages/manual-app`                                     | 这个程序：窗口、项目、进度和打包 |
| `packages/desktop/src/process/services/memory/manual`     | 查代码、写正文、复核、生成 Word  |
| `packages/desktop/src/process/services/todo/docStandards` | 模板、格式和内容清单             |
| `packages/web-host`                                       | 启动 AionCore                    |
| `resources/bundled-mcp/todo-mcp`                          | 模型领取任务、交回结果用的工具   |

模型由 [AionCore](https://github.com/YYH930477157/AionCore) 调用，版本写在 `package.json` 的 `aioncoreVersion`。

## 和 Woody 的关系

`packages/desktop` 下的代码和 [Woody](https://github.com/YYH930477157/Woody) 共用，在 Woody 的仓库里维护，用 `packages/manual-app/standalone/export.js` 导出到这里。直接改这里的文件，下次导出会被覆盖。

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。Woody 基于 [AionUi](https://github.com/iOfficeAI/AionUi)。
