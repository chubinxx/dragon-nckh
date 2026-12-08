param([string]$ModelPath)
$ErrorActionPreference = 'Stop'
$taskRoot = (Get-Item -LiteralPath $PSScriptRoot).Parent.Parent.FullName
$pythonPath = Join-Path $taskRoot '.venv-model-test\Scripts\python.exe'
if (-not $ModelPath) { $ModelPath = Join-Path $taskRoot 'model' }
if (-not (Test-Path -LiteralPath $pythonPath)) { throw 'Install inference/requirements.txt in a Python 3.12 environment first.' }
$env:MODEL_PATH = (Resolve-Path -LiteralPath $ModelPath).Path
& $pythonPath -X utf8 (Join-Path $PSScriptRoot 'inference\app.py')
exit $LASTEXITCODE
