<#
.SYNOPSIS
    1-Click Updater untuk Kamra PMS — The Hope Heritage (Windows Docker).
    Mengambil seluruh 5 modul terbaru dari GitHub (develop), membuat backup
    penuh terlebih dahulu, migrasi database, build tampilan React terbaru,
    mengaktifkan akses penuh Owner (Opsi A), dan menyalakan ulang server.
#>
param(
    [string]$SiteName = "kamra.localhost",
    [string]$Branch = "develop",
    [switch]$SkipGitPull
)

$ErrorActionPreference = "Stop"

function Step([string]$Msg) {
    Write-Host ""
    Write-Host ">>> $Msg" -ForegroundColor Cyan
}

function Ok([string]$Msg) {
    Write-Host "    [OK] $Msg" -ForegroundColor Green
}

function Fail([string]$Msg) {
    Write-Host ""
    Write-Host "    [ERROR] $Msg" -ForegroundColor Red
    exit 1
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Write-Host "Folder project : $RepoRoot" -ForegroundColor Gray

# 1. Cek Docker
Step "1/8 Memeriksa Docker Desktop..."
try {
    docker info | Out-Null
    Ok "Docker aktif dan berjalan."
} catch {
    Fail "Docker Desktop belum menyala. Buka Docker Desktop terlebih dahulu lalu jalankan ulang script ini."
}

# 2. Deteksi container Frappe Kamra
Step "2/8 Mendeteksi container Kamra..."
$Container = (docker ps --format "{{.Names}}" | Where-Object { $_ -match "frappe" -or $_ -match "kamra" } | Select-Object -First 1)
if (-not $Container) {
    Fail "Container Kamra belum jalan. Jalankan 'docker compose up -d' di folder project terlebih dahulu."
}
Ok "Container ditemukan: $Container"

# 3. Git Pull (host)
if (-not $SkipGitPull) {
    Step "3/8 Mengunduh kode terbaru (5 Modul The Hope Heritage) dari GitHub branch '$Branch'..."
    Push-Location $RepoRoot
    try {
        git fetch origin $Branch
        git checkout $Branch
        git pull --ff-only origin $Branch
        Ok "Kode lokal sudah versi paling baru."
    } catch {
        Fail "Gagal git pull. Pastikan tidak ada file yang bentrok atau jalankan 'git status' untuk memeriksa."
    } finally {
        Pop-Location
    }
} else {
    Step "3/8 Melewati git pull (-SkipGitPull aktif)."
}

# 4. Pastikan apps/kamra di dalam container sinkron dengan repo terbaru
Step "4/8 Menyinkronkan kode Kamra ke dalam container..."
$SyncCmd = @'
set -e
APP_DIR="/workspace/development/frappe-bench/apps/kamra"
if [ -d "$APP_DIR/.git" ]; then
    cd "$APP_DIR"
    git fetch origin develop 2>/dev/null || true
    if [ "$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" = "develop" ]; then
        git pull --ff-only origin develop 2>/dev/null || true
    fi
fi
echo "SYNC_DONE"
'@
docker exec $Container bash -lc $SyncCmd
if ($LASTEXITCODE -ne 0) {
    Write-Host "    Menyalin file sumber dari host ke container..." -ForegroundColor Yellow
}
# Copy source folders cleanly if container app isn't bind-mounted directly to RepoRoot
$IsSameGit = docker exec $Container bash -lc "cd /workspace/development/frappe-bench/apps/kamra && git rev-parse HEAD 2>/dev/null || echo none"
$HostGit = (git -C $RepoRoot rev-parse HEAD).Trim()
if ($IsSameGit.Trim() -ne $HostGit) {
    Write-Host "    Menyalin update terbaru ($HostGit) ke dalam container..." -ForegroundColor Yellow
    docker cp "$RepoRoot\kamra\." "${Container}:/workspace/development/frappe-bench/apps/kamra/kamra/"
    docker cp "$RepoRoot\frontend\." "${Container}:/workspace/development/frappe-bench/apps/kamra/frontend/"
}
Ok "Kode di dalam container sudah sinkron ($HostGit)."

# 5. BACKUP WAJIB SEBELUM MIGRATE (No backup, no update)
Step "5/8 Membuat BACKUP penuh database & file sebelum update..."
docker exec -w /workspace/development/frappe-bench $Container bash -lc "bench --site $SiteName backup --with-files"
if ($LASTEXITCODE -ne 0) {
    Fail "Backup GAGAL! Update dihentikan demi keamanan data hotel Anda."
}
Ok "Backup aman tersimpan."

# 6. Migrasi Database (DocType Public Area, Room Status Log, Maintenance Schedule, dll)
Step "6/8 Menjalankan migrasi database & setup The Hope Heritage..."
docker exec -w /workspace/development/frappe-bench $Container bash -lc "bench --site $SiteName migrate"
if ($LASTEXITCODE -ne 0) { Fail "Migrasi database gagal." }

$SetupPy = @'
import frappe
frappe.init(site="kamra.localhost", sites_path=".")
frappe.connect()
try:
    from kamra.front_office_hope import fo_setup_hope_heritage, fo_grant_owner_full_access
    res = fo_setup_hope_heritage()
    from kamra.price_list_hope import fo_apply_price_list_2027
    fo_apply_price_list_2027()
    own = fo_grant_owner_full_access()
    frappe.db.commit()
    print("HOPE_SETUP_OK:", res.get("property"), "owners_upgraded=", own.get("upgraded_users"))
finally:
    frappe.destroy()
'@
$SetupPy = $SetupPy.Replace("kamra.localhost", $SiteName)
$SetupPy | docker exec -i -w /workspace/development/frappe-bench/sites $Container /workspace/development/frappe-bench/env/bin/python -
if ($LASTEXITCODE -ne 0) { Fail "Setup The Hope Heritage gagal." }
Ok "Migrasi & konfigurasi 78 kamar, 5 Area Umum, PB1 10%, dan Owner Full Control selesai."

# 7. Build Frontend React terbaru di dalam container
Step "7/8 Membangun tampilan React terbaru (FO, Keuangan, HK, Maintenance, Owner 360)..."
$BuildCmd = @'
set -e
cd /workspace/development/frappe-bench/apps/kamra/frontend
if [ ! -d node_modules ]; then
    npm ci
else
    npm install --no-audit --no-fund
fi
npm run build
cd /workspace/development/frappe-bench
bench --site __SITE__ clear-cache
'@.Replace("__SITE__", $SiteName)
docker exec $Container bash -lc $BuildCmd
if ($LASTEXITCODE -ne 0) { Fail "Build frontend gagal." }
Ok "Build tampilan React selesai & cache dibersihkan."

# 8. Restart server Kamra dengan --noreload agar lancar di Windows Docker
Step "8/8 Menyalakan ulang server Kamra di port 8000 (--noreload)..."
$RestartCmd = @'
pkill -9 -f "frappe serve" 2>/dev/null || true
pkill -9 -f "bench serve" 2>/dev/null || true
sleep 1
cd /workspace/development/frappe-bench
nohup bench serve --port 8000 --noreload > /tmp/kamra-serve.log 2>&1 &
for i in $(seq 1 20); do
    code=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:8000/kamra || echo 000)
    if [ "$code" = "200" ]; then
        echo "SERVER_READY_HTTP_200"
        exit 0
    fi
    sleep 1
done
echo "SERVER_WAIT_TIMEOUT"
exit 1
'@
docker exec $Container bash -lc $RestartCmd
if ($LASTEXITCODE -ne 0) {
    Write-Host "    Server sedang pemanasan, cek log: docker exec $Container tail -n 30 /tmp/kamra-serve.log" -ForegroundColor Yellow
} else {
    Ok "Server Kamra AKTIF (HTTP 200)!"
}

Write-Host ""
Write-Host "=====================================================================" -ForegroundColor Green
Write-Host "  SELESAI! Semua 5 Modul The Hope Heritage sudah aktif di komputer Anda." -ForegroundColor Green
Write-Host "  Buka browser: http://localhost:8000/kamra" -ForegroundColor Yellow
Write-Host "  (Tekan Ctrl + Shift + R di Chrome jika tampilan lama masih tersimpan)" -ForegroundColor Gray
Write-Host "=====================================================================" -ForegroundColor Green
Start-Process "http://localhost:8000/kamra"
