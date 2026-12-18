import { build } from 'vite'
import { readFileSync as file, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { read,write } from 'ktx-parse'

const assets={}
function add(path,bytes=file('public/'+path),mime='application/octet-stream'){
  assets[path]='data:'+mime+';base64,'+Buffer.from(bytes).toString('base64')
}
for(const name of ['asphalt_02','ballast','concrete_floor','concrete_floor_worn_001','corrugated_iron']){
  for(const suffix of ['','-normal']){
    const path='textures/'+name+suffix+'.ktx2'
    const k=read(file('public/'+path))
    while(k.pixelWidth>(suffix?512:1024)&&k.levels.length>1){
      k.pixelWidth>>=1;k.pixelHeight>>=1;k.levels.shift()
    }
    k.levelCount=k.levels.length
    add(path,write(k))
  }
}
add('textures/sunrise.ktx2')
add('daylight.bin')
for(const name of ['train','ramen'])add('station/'+name+'.webp',undefined,'image/webp')
const result=await build({
  configFile:false,publicDir:false,resolve:{dedupe:['three']},
  build:{write:false,target:'es2022',minify:'oxc',
    rolldownOptions:{input:resolve('studio/main.js'),output:{codeSplitting:false}}}
})
const chunks=result.output.filter(f=>f.type==='chunk')
if(chunks.length!==1||chunks[0].imports.length)throw Error('Studio requires one self-contained bundle')
const notices=['LICENSE','node_modules/three/LICENSE','node_modules/ktx-parse/LICENSE','licenses/gputex.txt','licenses/zstddec.txt','CREDITS.md'].map(f=>file(f,'utf8')).join('\n')
const code='/*!\n'+notices.replaceAll('*/','* /')+'\n*/\n'+'globalThis.koenjiAssets='+JSON.stringify(assets)+';\n'+chunks[0].code
mkdirSync('engine/release',{recursive:true})
writeFileSync('engine/release/Koenji-Studio.html',file('studio/index.html','utf8')
  .replace('<script type="module" src="./main.js"></script>',()=>'<script type="module">'+code.replace(/<\/script/gi,'<\\/script')+'</script>'))
