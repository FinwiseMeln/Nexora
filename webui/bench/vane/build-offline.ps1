param([string]$Tag = 'nexora-vane:local-build')
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '../../vane-src-ui')
try {
  # Reuse the current UI image's actual Montserrat subsets, builder only.
  $fontStep = @'
COPY --from=nexora-vane:ui-i1 /home/vane/public/_next/static/ /tmp/fonts/
RUN <<'SH'
set -e
cat > /tmp/montserrat.cjs <<'JS'
const fs = require('node:fs')
const dir = '/tmp/fonts/css/'
const css = fs.readdirSync(dir).filter(n=>n.endsWith('.css')).map(n=>fs.readFileSync(dir+n,'utf8')).join('\n')
const faces = css.match(/@font-face\{font-family:Montserrat;[^}]+\}/g)
if (!faces || faces.length !== 20) throw Error('Unexpected Montserrat font set')
const rules = faces.map(f=>(f.includes('.p.woff2')?'/* latin */\n':'/* subset */\n')+
  f.replace('src:url(/_next/static/', 'src: url(/tmp/fonts/')).join('\n')
module.exports = new Proxy({}, {get:(_,url)=>String(url).includes('Montserrat') ? rules : undefined})
JS
NEXT_FONT_GOOGLE_MOCKED_RESPONSES=/tmp/montserrat.cjs yarn build
SH
'@
  $recipe=Get-Content -Raw -LiteralPath Dockerfile.nexora
  # Use the installed release, including its dependencies and local fonts.
  $recipe = $recipe -replace 'itzcrazykns1337/vane@sha256:[a-f0-9]{64}', 'nexora-vane:ui-i1'
  if (!$recipe.Contains('RUN yarn build')) {throw 'Unexpected build recipe'}
  $recipe.Replace('RUN yarn build',$fontStep) | docker build --network none -f - -t $Tag .
  if ($LASTEXITCODE -ne 0) {throw 'Offline build failed'}
} finally {
  Pop-Location
}
