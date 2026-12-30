# Regenera src-tauri/resources/oui.json desde el registro IEEE MA-L.
#
# Uso por defecto (descarga el CSV publico del IEEE):
#   pwsh -File scripts/update-oui.ps1
#
# Uso con un archivo local (CSV del IEEE o formato "manuf" de Wireshark):
#   pwsh -File scripts/update-oui.ps1 -InputFile .\oui.csv
#
# El JSON generado usa claves OUI de 6 caracteres hexadecimales en mayusculas
# sin separadores, por ejemplo: "F4F26D": "TP-Link Technologies Co.,Ltd.".

[CmdletBinding()]
param(
    [string]$OutputPath = (Join-Path $PSScriptRoot "..\src-tauri\resources\oui.json"),
    [string]$SourceUrl = "https://standards-oui.ieee.org/oui/oui.csv",
    [string]$InputFile = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function ConvertTo-JsonString {
    param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Value)

    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    foreach ($ch in $Value.ToCharArray()) {
        switch ($ch) {
            '"' { [void]$sb.Append('\"') }
            '\' { [void]$sb.Append('\\') }
            "`b" { [void]$sb.Append('\b') }
            "`f" { [void]$sb.Append('\f') }
            "`n" { [void]$sb.Append('\n') }
            "`r" { [void]$sb.Append('\r') }
            "`t" { [void]$sb.Append('\t') }
            default {
                if ([int]$ch -lt 0x20) {
                    [void]$sb.Append(('\u{0:x4}' -f [int]$ch))
                } else {
                    [void]$sb.Append($ch)
                }
            }
        }
    }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function Normalize-Vendor {
    param([Parameter(Mandatory = $true)][string]$Vendor)

    $clean = ($Vendor -replace '\s+', ' ').Trim()
    # El registro publica algunas marcas en mayusculas; conserva la grafia de marca conocida.
    if ($clean -match '^Tp-Link\b') {
        $clean = 'TP-Link' + $clean.Substring(7)
    }
    return $clean
}

function Add-VendorEntry {
    param(
        [Parameter(Mandatory = $true)][System.Collections.Generic.SortedDictionary[string, string]]$Entries,
        [Parameter(Mandatory = $true)][string]$Key,
        [Parameter(Mandatory = $true)][string]$Vendor
    )

    $normalizedKey = $Key.Trim().ToUpperInvariant()
    if ($normalizedKey -notmatch '^[0-9A-F]{6}$' -or $normalizedKey -eq '000000') {
        return
    }
    # IEEE MA-L asigna prefijos globalmente administrados (bit U/L = 0).
    # Se descartan prefijos con bit U/L activo para no tapar la deteccion de
    # MAC aleatorias/privadas en tiempo de consulta.
    if (([Convert]::ToInt32($normalizedKey.Substring(0, 2), 16) -band 0x02) -ne 0) {
        return
    }
    $normalizedVendor = Normalize-Vendor -Vendor $Vendor
    if ([string]::IsNullOrWhiteSpace($normalizedVendor)) {
        return
    }
    $Entries[$normalizedKey] = $normalizedVendor
}

$tempFile = $null
$sourcePath = $InputFile

if ([string]::IsNullOrWhiteSpace($sourcePath)) {
    $tempFile = Join-Path ([System.IO.Path]::GetTempPath()) ("netdock-oui-{0}.tmp" -f [Guid]::NewGuid().ToString("N"))
    Write-Host "Descargando registro IEEE MA-L desde $SourceUrl ..."
    Invoke-WebRequest -Uri $SourceUrl -OutFile $tempFile -UseBasicParsing
    $sourcePath = $tempFile
}

if (-not (Test-Path -LiteralPath $sourcePath)) {
    throw "No se encontro el archivo de entrada: $sourcePath"
}

$entries = New-Object 'System.Collections.Generic.SortedDictionary[string,string]' ([System.StringComparer]::Ordinal)

try {
    $firstLine = Get-Content -LiteralPath $sourcePath -TotalCount 1 -Encoding UTF8
    $isIeeeCsv = $firstLine -match '^\uFEFF?Registry\s*,\s*Assignment\s*,'

    if ($isIeeeCsv) {
        Write-Host "Leyendo CSV del IEEE..."
        foreach ($row in (Import-Csv -LiteralPath $sourcePath -Encoding UTF8)) {
            if ($row.Registry -ne 'MA-L') { continue }
            $assignment = [string]$row.Assignment
            if ($assignment -notmatch '^[0-9A-Fa-f]{6}$') { continue }
            $vendor = [string]$row.'Organization Name'
            Add-VendorEntry -Entries $entries -Key $assignment -Vendor $vendor
        }
    } else {
        Write-Host "Leyendo formato manuf (IEEE MA-L / MA-M / MA-S)..."
        foreach ($line in (Get-Content -LiteralPath $sourcePath -Encoding UTF8)) {
            if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith('#')) { continue }

            $fields = $line -split "`t"
            if ($fields.Count -lt 3) { continue }

            # Solo bloques MA-L: 3 octetos exactos sin mascara /28 ni /36.
            if ($fields[0].Trim() -notmatch '^[0-9A-Fa-f]{2}:[0-9A-Fa-f]{2}:[0-9A-Fa-f]{2}$') { continue }

            $key = $fields[0].Trim() -replace ':', ''
            $vendor = $fields[2]
            Add-VendorEntry -Entries $entries -Key $key -Vendor $vendor
        }
    }
} finally {
    if ($tempFile -and (Test-Path -LiteralPath $tempFile)) {
        Remove-Item -LiteralPath $tempFile -Force -ErrorAction SilentlyContinue
    }
}

if ($entries.Count -eq 0) {
    throw "No se obtuvieron entradas OUI del origen indicado."
}

if ([System.IO.Path]::IsPathRooted($OutputPath)) {
    $outputFullPath = [System.IO.Path]::GetFullPath($OutputPath)
} else {
    $outputFullPath = [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $OutputPath))
}
$outputDir = Split-Path -Parent $outputFullPath
if (-not (Test-Path -LiteralPath $outputDir)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

$sb = New-Object System.Text.StringBuilder
[void]$sb.Append("{`n")
$index = 0
$lastIndex = $entries.Count - 1
foreach ($pair in $entries.GetEnumerator()) {
    [void]$sb.Append("  ")
    [void]$sb.Append((ConvertTo-JsonString -Value $pair.Key))
    [void]$sb.Append(": ")
    [void]$sb.Append((ConvertTo-JsonString -Value $pair.Value))
    if ($index -lt $lastIndex) {
        [void]$sb.Append(",")
    }
    [void]$sb.Append("`n")
    $index++
}
[void]$sb.Append("}`n")

[System.IO.File]::WriteAllText($outputFullPath, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
Write-Host ("Generado {0} con {1} entradas OUI MA-L." -f $outputFullPath, $entries.Count)
