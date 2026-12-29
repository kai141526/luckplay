# Luckplay · AI 运维授权与采购审批

**管理员一次安装 [LuckplayAccess.json](LuckplayAccess.json)，日常保留观察身份。** 这是 CloudFormation 模板，不要粘贴到 IAM 用户策略编辑器。安装只管理 IAM 资源，不创建服务器、桶、数据库、队列或负载均衡。旧栈首次升级 v5 时选择「替换当前模板」，上传新版 JSON，后续仅调整参数时可使用当前模板。

## 首次安装

v2 使用客户托管策略 LuckplayInventoryTH 直接附加到 luckplay-ai-ops，避免占用用户共享的 2,048 字符内联策略额度。若旧栈为 ROLLBACK_COMPLETE，请核对是本次失败的授权栈，保留事件记录后删除该失败栈并等待删除完成，再用最新模板重建。无需删除已有用户、登录策略或只读策略。

1. 用独立、有 MFA 的管理员身份登录账号 736378566829，选择泰国 ap-southeast-7。不要将管理员会话或管理员 CLI 配置交给机器人。先查同名角色、实例配置文件及用户已有权限，遇到冲突先核实归属。
2. 在 IAM 检查 luckplay-ai-ops 的用户、组、边界及可代入的其他角色。保留本地登录授权与只读巡检。若已附加旧的单桶临时写策略，应撤掉对应的临时授权。确认无直接写权限、无其他可绕过审批的角色、无修改此栈或 IAM 的权限。模板只新增策略，不会撤掉已有授权。
3. CloudFormation → 创建堆栈 → 使用现有模板 → 上传上述 JSON。堆栈名建议 luckplay-ai-access，ApprovedScope 选 Locked，ApprovedUntil 保留默认过去时间。核对更改集，确认创建命名 IAM 资源后提交。不要把 CloudFormation 管理权授给 AI。若管理员设置权限边界或组织策略，需逐项确认是否允许这些受限操作。
4. 等待 CREATE_COMPLETE。管理员用 IAM Access Analyzer 校验生成的策略，复核用户与角色实际权限。确认关闭时四个临时角色均无法代入，日常巡检保持可用。先在 DevMedia 做最小范围验收。安装授权栈不代表批准创建桶。

## 授权范围

| ApprovedScope | 代入角色 | 覆盖范围 |
|---|---|---|
| Locked | 无 | 新增泰国区库存查询，不读取数据库内容、密钥值或日志正文。保留原有观察策略 |
| DevMedia | LuckplayDevMedia | 单个 DEV 文件桶的创建、标签、加密、公共访问阻止、所有权与版本配置。v3 仅可读写 smoke/luckplay.png，不能删除对象或桶 |
| DevHost | LuckplayDevHost | 泰国区 VPC、EC2 t3.large、EBS、EIP、安全组等创建，指定 DEV 实例角色传递给 EC2。仅支持准备基础设施，不包含远程命令 |
| DevBundle | LuckplayDevMedia 和 LuckplayDevHost | v4 同时开启两个 DEV 角色，共用截止时间，分别执行两份 Terraform 计划。生产角色保持关闭。DEV 不授予新增安全组入站规则权限 |
| DevOps | LuckplayDevOps | v5 独立的 SSM Run Command 窗口，只向泰国 i-083da85053d8cf076 且 Project=luckplay、Environment=dev 的主机发送 AWS-RunShellScript。该角色没有采购权限 |
| ProdPlatform | LuckplayProdPlatform | 生产网络、ECS Fargate、ECR、服务伸缩、ALB、RDS MySQL、ElastiCache、SQS、生产文件桶、WAF、日志与告警的基础开通权限 |

管理员模板预建 DEV SSM 实例身份、生产任务及执行身份。生产任务身份初始无业务权限，执行身份仅拉取指定前缀镜像、写指定日志。生产资源遵循 luckplay-prod- 前缀及 Project=luckplay、Environment=prod 标签。DEV 使用 Environment=dev。部分创建、网络及伸缩 API 的范围较宽，尤其生产伸缩授权覆盖该区域 ECS 命名空间。生产上线前优先隔离 AWS 账号并按最终资源 ARN 收紧，迁往新账号需更新账号与信任设计。

**权限边界**：模板未授权任意 IAM 写入、修改授权栈、支付、读取密钥、数据库登录、ECS Exec、删除或销毁云资源。仅 DevOps 可向指定主机发送 SSM 命令。预留的服务关联角色创建权仅限列出的 AWS 服务。正式应用接入时按任务分配秘密、KMS、文件和队列数据权限。证书、WAF 绑定、备份恢复、生产服务依赖和升级回退可能需要补充精确权限。实际授权以具体 Terraform plan、IAM 模拟及服务端结果为准。不要为了消除单个拒绝授予全局 FullAccess。

## 每次采购或变更

1. AI 先出单，包含环境、区域、产品、数量、规格、一次性及每月增量、自动扩缩上下限、风险、验证与回退路径。负责人逐单明确同意，变更范围扩大必须再次确认。批次内已批准的自动伸缩可按原区间运行。
2. 负责人自行更新同一堆栈，选择使用当前模板，仅更改 ApprovedScope 和 ApprovedUntil。一次只开一个范围。到期时间使用 UTC，建议 30 分钟，可在 PowerShell 运行 `[DateTime]::UtcNow.AddMinutes(30).ToString("yyyy-MM-ddTHH:mm:ssZ")` 生成。检查变更集只涉及预期权限；确认 UPDATE_COMPLETE。
3. AI 使用 luckplay-observe 作为源身份，按对应角色申请短期 STS 会话，核验 ARN 后再做计划。临时凭证不得出现在聊天、日志、仓库或 Terraform 变量中。复核计划与批准范围一致，若有非预期替换、销毁或费用增长，停止并重新确认。
4. 验证结果并更新环境台账。管理员立即把范围恢复 Locked，同时重置过期时间，确认堆栈更新成功并复查 CloudTrail。避免在同一范围仍有旧会话时重开，必要时由管理员撤销旧会话。

信任策略与执行策略均检查截止时间，窗口关闭后拒绝角色后续请求，IAM 变更存在传播延迟。审批窗口不是一次性令牌，不能限制购买数量或绑定计划哈希；已发起的操作和已创建的资源不会随窗口到期自动停止。日常账号不能自行放行。若要求逐计划强制审批，应另接带独立审批人的部署流水线。

DEV 联合部署仅计划一个私有桶和一台全天运行的 EC2，无自动扩容组。IAM 不限制创建次数，执行前须核对计划及现有实例、磁盘和公网地址。测试完成将范围恢复 Locked，已创建的资源继续计费。清理须由具备权限的管理员另行确认并执行。

## DEV 主机运维

管理员升级 v5 时替换模板，选 DevOps 并重新填写 ApprovedUntil，勿沿用采购窗口的长期截止时间。切换将关闭 DevBundle。日常观察身份只新增此实例 GetConnectionStatus。首次确认 UPDATE_COMPLETE 后，在独立 PowerShell 进程运行 `powershell.exe -NoProfile -File .\check-dev-ssm.ps1`（从本目录运行）。脚本使用 15 分钟临时身份，仅检查 UID、内核、运行时间、磁盘、内存。保存命令 ID 供审计，不记录凭证。

Run Command 在 Linux 上有 root 权限，可改写主机和读取本机数据。脚本的只读检查不限制角色可下发的其他命令。禁止在命令、参数和输出中放入密钥。GetCommandInvocation 无资源级限制，窗口内可凭命令和实例 ID 查询泰国区其他执行结果，不授予列表权限。未开放交互会话或端口转发。实际部署另行审查变更、回退与备份。用完恢复 Locked 并重置截止时间，核对 CloudTrail 和 Run Command 历史。关闭授权不会撤回已下发命令或回滚主机变更。

## 维护

修改 [build.py](build.py) 后在本目录运行 `python build.py`，检查生成 JSON 的差异，再执行 `cfn-lint -t LuckplayAccess.json -r ap-southeast-7`。只向管理员交付审核后的 JSON。参考 [CloudFormation IAM 资源确认](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-iam-template.html)、[IAM 时间条件](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html)、[PassRole](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html)。
