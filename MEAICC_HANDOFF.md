# meaicc 模型配置交接

已按用户确认的方案在当前工作区实现，未提交、未部署。接手时先查看 `git status --short`，新增源码也要保留。后续主要工作是用实际渠道验收。

## 需求与实现

- 「拉取模型」从绑定渠道的 `/v1/models` 获取模型 ID，从 `/api/pricing` 获取分辨率、参数说明、结构化请求参数和时长。重新打开配置页时读取已保存的上游库。参数接口失败时保留同一渠道同一地址下已有模型的历史资料，并显示提示。
- 独立模型和系列模型档位均支持搜索、下拉选择和手填上游名。选中后带入对应分辨率、时长、默认秒数和说明。上游库保留结构化参数供查阅。
- 「更新模型」重新拉取并预览差异，按模型类型和字段勾选，确认后保存当前配置。默认保留手工修改，跳过其他渠道已绑定的行、缺失模型和冲突。旧配置没有来源渠道时按上游名称匹配，已有值默认受保护。更新不改模型映射、启用状态或价格。
- 后台配置和用户模型详情显示「支持时长」「参数说明」。支持 `5-30s`、`10s`、`5/10/15s`、`≤30s`。未知时长显示横线，系列档位可继承系列限制。预扣和提交共用时长校验和默认值。

## 代码入口

- `controller/task_plugin_settings.go`、`controller/task_plugin_catalog.go`、`controller/meaicc_parameters.go`、`controller/meaicc_catalog_store.go` 负责发现、解析和存取。原接口增加 `saved_only`。服务端目录默认为 `data/meaicc`，可用 `MEAICC_CATALOG_DIR` 指定。按渠道 ID 和地址摘要区分文件，未增加数据库表。
- `plugins/tasks/meaicc/plugin.js` 版本 1.5.0，`pkg/jsplugin/model_resolutions.go` 与现有插件 API v1 文档和类型增加可选 `duration`。
- `web/src/features/task-plugins/` 中的 `lib/model-catalog.ts`、`components/model-update-preview.tsx`、`components/task-plugin-settings-panel.tsx` 处理同步、搜索和预览。用户端入口为 `web/src/features/pricing/components/model-resolution-list.tsx`。七种语言已同步。

## 剩余验收

1. 用测试环境的真实 meaicc 绑定渠道拉取，核对返回的参数名、时长单位、分辨率和档位。当前上游测试使用本地 HTTP 模拟服务。如果实际接口不提供时长，需手填，遇到歧义时核对原始说明。
2. 在中文界面分别选择独立模型和系列档位，保存后刷新并切换渠道，确认目录隔离。编辑说明后预览更新，分别验证取消、保留手工值、主动覆盖和停用档位。确认用户端模型详情显示与后台一致。
3. 部署前确认服务账号可写目录，容器挂持久卷，多实例共享同一目录。核实实际供应商仍按上游模型名区分分辨率。现有插件将分辨率用于选择上游模型，未改变上游传参协议。

## 已执行的检查

项目根目录下通过

```powershell
go test ./controller ./plugins ./pkg/jsplugin -run 'Meaicc|TaskPluginSettings|ModelResolution|PluginResolution|BuiltinPlugins' -count=1
go test ./pkg/jsplugin -run 'Settings|Resolution' -count=1
git diff --check
```

在 `web/` 下通过，前端 3 个文件共 28 项测试。并行构建期间 Vitest 子进程启动超时，改用单线程复跑通过。

```powershell
bun run test src/features/task-plugins/__tests__/task-plugin-settings-panel.test.tsx src/features/pricing/__tests__/model-details-api.test.tsx src/components/ui/__tests__/combobox.test.tsx --maxWorkers=1 --pool=threads
node_modules/.bin/tsgo.exe -b --pretty false
bun run build
bun run i18n:sync
```

修改的前端文件已通过 oxlint。插件检查保留原有的 metadata 解析异常缺少 cause 的告警。较宽的 Go 测试筛选还触发了无关的 `TestPasskeyDomainSettingsAcceptExactHTTPSInternalHosts`，因 Windows 占用临时 `audit.db` 清理失败。未修改该测试或认证流程。
