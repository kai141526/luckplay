param(
    [string]$CorePublicUrl = "http://127.0.0.1:9999",
    [string]$CoreAdminUrl = "http://127.0.0.1:9443",
    [string]$HubPublicUrl = "http://127.0.0.1:18711",
    [string]$HubInternalUrl = "http://127.0.0.1:18712",
    [string]$HubLogisticsUrl = "http://127.0.0.1:8444",
    [string]$EdgeBaseUrl = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Assert-True($Condition, $Message) {
    if (-not $Condition) {
        throw "ASSERTION FAILED: $Message"
    }
    Write-Host "[PASS] $Message" -ForegroundColor Green
}

Write-Host "==> Probing luckplay-core-server public listener ($CorePublicUrl)" -ForegroundColor Cyan
$pubResp = Invoke-WebRequest -Uri "$CorePublicUrl/healthz" -UseBasicParsing
Assert-True ($pubResp.StatusCode -eq 200) "GET $CorePublicUrl/healthz returned 200"
Assert-True ([string]::IsNullOrWhiteSpace($pubResp.Headers["X-Server-Time-Ms"]) -eq $false) "Response includes X-Server-Time-Ms header"
$pubJson = $pubResp.Content | ConvertFrom-Json
Assert-True ($pubJson.code -eq "OK") "Public /healthz envelope code is OK"
Assert-True ($pubJson.server_time_ms -gt 1700000000000) "Public /healthz envelope has valid server_time_ms"

Write-Host "==> Verifying /admin/* is NOT exposed on public listener ($CorePublicUrl)" -ForegroundColor Cyan
$adminOnPubStatus = 0
try {
    $null = Invoke-WebRequest -Uri "$CorePublicUrl/admin/healthz" -UseBasicParsing
    $adminOnPubStatus = 200
} catch {
    if ($_.Exception.Response) {
        $adminOnPubStatus = [int]$_.Exception.Response.StatusCode
    }
}
Assert-True ($adminOnPubStatus -eq 404) "GET $CorePublicUrl/admin/healthz rejected with 404"

Write-Host "==> Probing luckplay-core-server admin listener ($CoreAdminUrl)" -ForegroundColor Cyan
$admResp = Invoke-WebRequest -Uri "$CoreAdminUrl/admin/healthz" -UseBasicParsing
Assert-True ($admResp.StatusCode -eq 200) "GET $CoreAdminUrl/admin/healthz returned 200"
$admJson = $admResp.Content | ConvertFrom-Json
Assert-True ($admJson.code -eq "OK" -and $admJson.data.listener -eq "admin") "Admin /admin/healthz envelope verified"

Write-Host "==> Probing luckplay-external-hub listeners ($HubPublicUrl, $HubInternalUrl, $HubLogisticsUrl)" -ForegroundColor Cyan
$hubResp = Invoke-WebRequest -Uri "$HubPublicUrl/healthz" -UseBasicParsing
Assert-True ($hubResp.StatusCode -eq 200) "GET $HubPublicUrl/healthz returned 200"
$mockResp = Invoke-WebRequest -Uri "$HubPublicUrl/mock/" -UseBasicParsing
Assert-True ($mockResp.StatusCode -eq 200) "GET $HubPublicUrl/mock/ returned 200"
$pubInternalStatus = 0
try {
    $null = Invoke-WebRequest -Uri "$HubPublicUrl/internal/v1/otp/send" -Method Post -UseBasicParsing
    $pubInternalStatus = 200
} catch {
    if ($_.Exception.Response) {
        $pubInternalStatus = [int]$_.Exception.Response.StatusCode
    }
}
Assert-True ($pubInternalStatus -eq 404) "POST $HubPublicUrl/internal/v1/otp/send rejected with 404 on public port"

$intHealthResp = Invoke-WebRequest -Uri "$HubInternalUrl/healthz" -UseBasicParsing
Assert-True ($intHealthResp.StatusCode -eq 200) "GET $HubInternalUrl/healthz returned 200"
$intUnauthStatus = 0
try {
    $null = Invoke-WebRequest -Uri "$HubInternalUrl/internal/v1/otp/send" -Method Post -UseBasicParsing
    $intUnauthStatus = 200
} catch {
    if ($_.Exception.Response) {
        $intUnauthStatus = [int]$_.Exception.Response.StatusCode
    }
}
Assert-True ($intUnauthStatus -eq 401) "POST $HubInternalUrl/internal/v1/otp/send without S2S signature rejected with 401"

$logResp = Invoke-WebRequest -Uri "$HubLogisticsUrl/healthz" -UseBasicParsing
Assert-True ($logResp.StatusCode -eq 200) "GET $HubLogisticsUrl/healthz returned 200"

if (-not [string]::IsNullOrWhiteSpace($EdgeBaseUrl)) {
    Write-Host "==> Probing Zone 1 Edge Nginx ($EdgeBaseUrl)" -ForegroundColor Cyan
    $edgeResp = Invoke-WebRequest -Uri "$EdgeBaseUrl/healthz" -Headers @{
        "X-Site-Country" = "FAKE"
        "X-Risk-IP-Hash-Curr" = "forged-curr"
        "X-Risk-IP-Hash-Prev" = "forged-prev"
        "X-Forwarded-For" = "1.2.3.4"
    } -UseBasicParsing
    Assert-True ($edgeResp.StatusCode -eq 200) "Zone 1 Edge /healthz returned 200"

    $edgeAdminStatus = 0
    try {
        $null = Invoke-WebRequest -Uri "$EdgeBaseUrl/admin/healthz" -UseBasicParsing
        $edgeAdminStatus = 200
    } catch {
        if ($_.Exception.Response) {
            $edgeAdminStatus = [int]$_.Exception.Response.StatusCode
        }
    }
    Assert-True ($edgeAdminStatus -eq 404) "Zone 1 Edge blocks /admin/* with 404"
}

Write-Host "All P0.1 probes passed!" -ForegroundColor Green
