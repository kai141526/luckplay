# Luckplay · AWS 基础设施

从 [DEV 部署记录](dev/DEPLOYMENTS.md) 了解实际进度。泰国区域为 ap-southeast-7，现阶段只准备 DEV。生产遵循[托管优先规划](../luckplay-ops/docs/05-aws-capacity.md)。

**先阅读 [AI 授权与采购审批](access/README.md)**。管理员一次安装权限栈，默认 Locked。每次新增收费服务、手动扩容、提高自动伸缩上限或其他写操作前，先向负责人列清目标、费用和风险，获得明确同意。DEV 主机依赖授权栈预置的实例配置文件。

| 目录 | 管理范围 | 状态边界 |
|---|---|---|
| [dev/media](dev/media/main.tf) | DEV 私有文件桶、公有访问阻止、所有权及加密 | 独立根目录，允许先准备文件桶 |
| [dev/host](dev/host/main.tf) | DEV 单机、网络、管理角色、弹性 IP 和数据盘 | 独立根目录，部署应用另行记录 |
| [prod](prod/README.md) | 生产预留 | 暂无可执行配置 |

## 本机核对

在此目录运行。AWS CLI 使用 IAM 用户 luckplay-ai-ops，禁止用 root 登录。登录只刷新会话，不会增加权限。两个 DEV 根均限制目标账号和区域。部署前另核对实际 ARN，避免在同账号下误用管理员。

```powershell
aws login --profile luckplay-observe
$env:AWS_PROFILE = 'luckplay-observe'
aws sts get-caller-identity --region ap-southeast-7
terraform fmt -check -recursive
terraform -chdir=dev/media init -backend=false
terraform -chdir=dev/media validate
terraform -chdir=dev/host init -backend=false
terraform -chdir=dev/host validate
```

## 准备部署

1. 先查同名桶、VPC、实例和 EIP。已有资源核实所有权后导入对应状态，禁止重复创建。现有只读策略和单桶创建策略均不足以管理完整 Terraform 配置。使用经批准的短期部署身份，按根目录分别授予必要的读写权限，PassRole 仅限指定 DEV 实例角色。
2. 两个目录当前分别使用本地状态。首次实际部署前确认加密备份和唯一操作人。多人或 CI 接管前迁移到专用私有版本化 S3 状态桶，启用状态锁，分别使用 dev/media/terraform.tfstate 与 dev/host/terraform.tfstate。禁止复用文件桶、提交状态或在第二台机器以空状态执行。
3. 在目标目录使用默认 workspace。主机按 [示例](dev/host/terraform.tfvars.example) 填本地 terraform.tfvars，核验泰国区 Canonical 镜像、可用区、t3.large 配额及网段。禁止把密钥写进变量、脚本、输出或交接记录。
4. 核对身份后，在对应目录执行 `terraform init`、`terraform plan '-out=dev.tfplan'` 和 `terraform show dev.tfplan`。检查增删替换、月费、权限和回退办法。确认后仅应用已审阅的计划。保留提供商锁文件，计划和状态保持在 Git 外。
5. 通过 `terraform output` 读取资源标识并复核 AWS 实际状态。确认单机管理通道可用后按卷 ID 识别数据盘，先检查已有文件系统，禁止格式化已有数据。应用部署、备份、回源验证和入口开放分批验收。每批更新部署记录。

当前主机配置仅允许 HTTPS 出站，默认无入站。使用 SSM 管理，先验证镜像中的 Agent 已上线。软件源使用 HTTPS。不要开放 SSH、数据库或内部端口。Nginx、证书、Cloudflare 回源认证和后台 Access 验收后，再单独增加仅 Cloudflare 官方来源的 443。容器级核心禁公网和外联访问隔离需在应用部署阶段验证。
