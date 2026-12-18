// Bundle the demo as one HTML file, including the module and both licenses.
import { build } from 'vite'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const html=readFileSync('demo/index.html','utf8')
const script=/<script type="module">([\s\S]*?)<\/script>/
const entry=resolve('demo/inline-entry.js')
const result=await build({
  configFile:false,publicDir:false,
  plugins:[{
    name:'demo-entry',
    resolveId(id){if(id===entry)return entry},
    load(id){if(id===entry)return html.match(script)[1]}
  }],
  build:{
    write:false,target:'es2022',minify:'oxc',
    rolldownOptions:{input:entry,output:{codeSplitting:false}}
  }
})
const chunks=result.output.filter(file=>file.type==='chunk')
if(chunks.length!==1 || chunks[0].imports.length)throw Error('Demo must be self-contained')
const code=chunks[0].code.replace(/<\/script/gi,'<\\/script')
const notices=['LICENSE','THREE-LICENSE.txt'].map(f=>readFileSync(f,'utf8')).join('\n')
mkdirSync('release',{recursive:true})
const page=html.replace(script,()=>'<script type="module">\n/*!\n'+notices+'*/\n'+code+'\n</script>')
writeFileSync('release/Koenji-Atrium.html',page)
