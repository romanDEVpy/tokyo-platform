import { build } from 'vite'
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import ts from 'typescript'

const read = file=>readFileSync(file,'utf8')
const banner='/*!\n'+read('LICENSE')+'\nThree.js\n'+read('THREE-LICENSE.txt')+'\n*/'
rmSync('dist',{recursive:true,force:true})
mkdirSync('dist')
for(const portable of [false,true]){
  await build({
    configFile:false,publicDir:false,
    build:{
      target:'es2022',emptyOutDir:false,
      lib:{entry:'src/index.ts',formats:['es'],fileName:()=>portable?'koenji.js':'index.js'},
      minify:portable?'oxc':false,
      rolldownOptions:{
        external:portable?[]:[/^three(?:\/|$)/],
        output:{banner,codeSplitting:false}
      }
    }
  })
}
const result=ts.transpileDeclaration(read('src/index.ts'),{
  fileName:'index.ts',compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},
  reportDiagnostics:true
})
if(result.diagnostics?.length)throw Error(result.diagnostics.map(d=>d.messageText).join('\n'))
writeFileSync('dist/index.d.ts',result.outputText)
