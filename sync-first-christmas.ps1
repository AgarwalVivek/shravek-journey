param(
    [Parameter(Mandatory = $true)]
    [string[]]$SourcePath,

    [string]$StorageAccount = 'shravekjourneyphotos',
    [string]$Container = 'photos',
    [string]$BlobPrefix = 'first-christmas-2026',

    # Upload only files not already in storage. Use only when earlier items keep their order.
    [switch]$SkipExisting
)

$ErrorActionPreference = 'Stop'
$manifestPath = Join-Path $PSScriptRoot 'js\firstchristmas-media.js'
$workPath = Join-Path $env:TEMP 'shravek-first-christmas\web'
$blobRoot = "https://$StorageAccount.blob.core.windows.net/$Container/$BlobPrefix"
$version = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$magick = (Get-Command magick -ErrorAction Stop).Source
$ffmpegCommand = Get-Command ffmpeg -ErrorAction SilentlyContinue
$ffmpeg = if ($ffmpegCommand) { $ffmpegCommand.Source } else {
    Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Filter ffmpeg.exe -Recurse -File |
        Select-Object -First 1 -ExpandProperty FullName
}

function Get-NaturalSortKey([string]$Name) {
    return [regex]::Replace($Name.ToLowerInvariant(), '\d+', { param($match) $match.Value.PadLeft(20, '0') })
}

$sources = foreach ($path in $SourcePath) {
    if (-not (Test-Path -LiteralPath $path -PathType Container)) { throw "Source folder not found: $path" }
    Get-ChildItem -LiteralPath $path -File |
        Where-Object { $_.Extension -match '^\.(jpe?g|png|heic|mp4|mov)$' } |
        Sort-Object @{ Expression = { Get-NaturalSortKey $_.Name } }, Name
}
if (-not $sources) { throw "No photos found in $($SourcePath -join ', ')" }
if (($sources | Where-Object Extension -match '^\.(mp4|mov)$') -and -not $ffmpeg) { throw 'FFmpeg is required to process videos.' }

$dirs = @{}
foreach ($kind in 'thumb', 'view', 'download') {
    $dirs[$kind] = Join-Path $workPath $kind
    New-Item -ItemType Directory -Force $dirs[$kind] | Out-Null
}

$photos = [System.Collections.Generic.List[object]]::new()
$sequence = 0
foreach ($source in $sources) {
    $sequence++
    $stem = '{0:d3}-{1}' -f $sequence, ($source.BaseName.ToLowerInvariant() -replace '[^a-z0-9]+', '-')
    $thumb = Join-Path $dirs.thumb "$stem.webp"

    if ($source.Extension -match '^\.(mp4|mov)$') {
        $fileName = "Avika-First-Christmas-{0:d3}.mp4" -f $sequence
        $video = Join-Path $dirs.download $fileName
        if (-not (Test-Path $video)) {
            & $ffmpeg -hide_banner -loglevel error -y -i $source.FullName -map_metadata -1 `
                -vf "scale='min(1920,iw)':-2" -c:v libx264 -preset medium -crf 23 -c:a aac -b:a 160k `
                -movflags +faststart -pix_fmt yuv420p $video
            if ($LASTEXITCODE -ne 0) { throw "Video conversion failed: $($source.FullName)" }
            & $ffmpeg -hide_banner -loglevel error -y -ss 1 -i $video -frames:v 1 -vf "scale='min(900,iw)':-2" $thumb
            if ($LASTEXITCODE -ne 0) { throw "Video poster creation failed: $($source.FullName)" }
        }
        $photos.Add([ordered]@{
            order = $sequence
            sourceName = $source.Name
            type = 'video'
            fileName = $fileName
            thumb = "$blobRoot/thumb/$stem.webp?v=$version"
            url = "$blobRoot/download/${fileName}?v=$version"
            download = "$blobRoot/download/${fileName}?v=$version"
        })
        continue
    }

    $fileName = "Avika-First-Christmas-{0:d3}.jpg" -f $sequence
    $view = Join-Path $dirs.view "$stem.webp"
    $download = Join-Path $dirs.download $fileName

    if (-not (Test-Path $download)) {
        & $magick $source.FullName -auto-orient -strip `
            '(' +clone -resize '4096x4096>' -quality 90 -write $download +delete ')' `
            '(' +clone -resize '2048x2048>' -quality 80 -define webp:method=6 -write $view +delete ')' `
            -resize '600x600^' -quality 72 -define webp:method=6 $thumb
        if ($LASTEXITCODE -ne 0) { throw "Image conversion failed: $($source.FullName)" }
    }
    if ($sequence % 25 -eq 0) { Write-Output "Processed $sequence / $($sources.Count)" }

    $photos.Add([ordered]@{
        order = $sequence
        sourceName = $source.Name
        type = 'image'
        fileName = $fileName
        thumb = "$blobRoot/thumb/$stem.webp?v=$version"
        url = "$blobRoot/view/$stem.webp?v=$version"
        download = "$blobRoot/download/${fileName}?v=$version"
    })
}

$zipName = 'Avika-First-Christmas-Photos.zip'
$zipPath = Join-Path $workPath $zipName
Remove-Item $zipPath -ErrorAction SilentlyContinue
Compress-Archive -Path (Join-Path $dirs.download '*') -DestinationPath $zipPath -CompressionLevel NoCompression

$storageKey = az storage account keys list --account-name $StorageAccount --query '[0].value' -o tsv
if (-not $storageKey) { throw "Unable to retrieve the storage key for $StorageAccount." }

$existing = @{}
if ($SkipExisting) {
    az storage blob list --account-name $StorageAccount --account-key $storageKey --container-name $Container `
        --prefix "$BlobPrefix/" --num-results '*' --query '[].name' -o tsv --only-show-errors |
        ForEach-Object { $existing[$_] = $true }
    if ($LASTEXITCODE -ne 0) { throw 'Unable to list existing blobs.' }
}

function Get-UploadSource([string]$Kind) {
    if (-not $SkipExisting) { return $dirs[$Kind] }
    $stage = Join-Path $workPath "upload\$Kind"
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force $stage | Out-Null
    Get-ChildItem $dirs[$Kind] -File |
        Where-Object { -not $existing["$BlobPrefix/$Kind/$($_.Name)"] } |
        Copy-Item -Destination $stage
    return $stage
}

foreach ($kind in 'thumb', 'view') {
    $source = Get-UploadSource $kind
    if (-not (Get-ChildItem $source -File)) { continue }
    az storage blob upload-batch --account-name $StorageAccount --account-key $storageKey `
        --destination $Container --destination-path "$BlobPrefix/$kind" --source $source `
        --overwrite true --content-cache-control 'public, max-age=31536000, immutable' --only-show-errors -o none
    if ($LASTEXITCODE -ne 0) { throw "Upload failed for $kind images." }
}

$downloadSource = Get-UploadSource 'download'
foreach ($type in 'jpg', 'mp4') {
    $files = Get-ChildItem $downloadSource -Filter "*.$type"
    if (-not $files) { continue }
    $contentType = if ($type -eq 'jpg') { 'image/jpeg' } else { 'video/mp4' }
    az storage blob upload-batch --account-name $StorageAccount --account-key $storageKey `
        --destination $Container --destination-path "$BlobPrefix/download" --source $downloadSource --pattern "*.$type" `
        --overwrite true --content-disposition 'attachment' --content-type $contentType `
        --content-cache-control 'public, max-age=31536000, immutable' --only-show-errors -o none
    if ($LASTEXITCODE -ne 0) { throw "Upload failed for $type downloads." }
}

az storage blob upload --account-name $StorageAccount --account-key $storageKey `
    --container-name $Container --name "$BlobPrefix/$zipName" --file $zipPath --overwrite true `
    --content-disposition "attachment; filename=$zipName" --content-type 'application/zip' `
    --only-show-errors -o none
if ($LASTEXITCODE -ne 0) { throw 'Upload failed for the zip archive.' }

$manifest = [ordered]@{
    hero = ($photos | Where-Object type -eq 'image' | Select-Object -First 1).url
    zip = "$blobRoot/${zipName}?v=$version"
    photos = $photos
}
[System.IO.File]::WriteAllText(
    $manifestPath,
    "window.FIRST_CHRISTMAS_MEDIA=$($manifest | ConvertTo-Json -Depth 6 -Compress);`n",
    [System.Text.UTF8Encoding]::new($false)
)
Write-Output "Uploaded $sequence photos and $zipName to $BlobPrefix; updated $manifestPath."
