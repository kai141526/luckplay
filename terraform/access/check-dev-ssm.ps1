# Run in a new PowerShell process. No parameters or arbitrary command input.
$ErrorActionPreference = 'Stop'
$aws = "$env:LOCALAPPDATA\Programs\Amazon\AWSCLIV2\aws.exe"
if (!(Test-Path $aws)) { $aws = (Get-Command aws.exe).Source }
$instance = 'i-083da85053d8cf076'
$region = 'ap-southeast-7'
$env:AWS_PAGER = ''
function Invoke-DevAwsJson {
    $result = & $aws @args --region $region --output json
    if ($LASTEXITCODE -ne 0) { throw 'AWS CLI request failed.' }
    $result | ConvertFrom-Json
}
$status = Invoke-DevAwsJson ssm get-connection-status --profile luckplay-observe --target $instance
if ($status.Status -ne 'connected') { throw "SSM status: $($status.Status)" }
$session = Invoke-DevAwsJson sts assume-role --profile luckplay-observe --role-session-name LuckplayDevCheck --duration-seconds 900 --role-arn arn:aws:iam::736378566829:role/LuckplayDevOps
$saved = @{}
try {
    foreach ($name in 'AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN') {
        $saved[$name] = [Environment]::GetEnvironmentVariable($name)
    }
    $env:AWS_ACCESS_KEY_ID = $session.Credentials.AccessKeyId
    $env:AWS_SECRET_ACCESS_KEY = $session.Credentials.SecretAccessKey
    $env:AWS_SESSION_TOKEN = $session.Credentials.SessionToken
    $identity = Invoke-DevAwsJson sts get-caller-identity
    if ($identity.Arn -ne 'arn:aws:sts::736378566829:assumed-role/LuckplayDevOps/LuckplayDevCheck') { throw 'Unexpected identity' }
    $sent = Invoke-DevAwsJson ssm send-command --instance-ids $instance --document-name AWS-RunShellScript --timeout-seconds 60 --comment 'DEV read-only SSM readiness' --parameters 'commands=[set -eu,id -u,uname -sr,uptime,lsblk -f,df -h /,free -m],executionTimeout=30'
    $id = $sent.Command.CommandId
    if (!$id) { throw 'Missing command ID' }
    Write-Output "SSM command: $id"
    & $aws ssm wait command-executed --command-id $id --instance-id $instance --region $region
    $result = Invoke-DevAwsJson ssm get-command-invocation --instance-id $instance --command-id $id
    if ($result.Status -ne 'Success') { throw "SSM check: $($result.Status)" }
    $result.StandardOutputContent
} finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
    $session = $null
}
