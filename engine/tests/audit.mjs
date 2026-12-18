import { strict as assert } from 'node:assert'
import { audit } from '../tools/audit-glb.mjs'

const data={asset:{version:'2.0'},meshes:[{primitives:[{attributes:{POSITION:0}}]}],
  accessors:[{componentType:5126,count:3,type:'VEC3',bufferView:0}],
  bufferViews:[{buffer:0,byteLength:36}],buffers:[{byteLength:36}]}
function glb(){
  const json=JSON.stringify(data)
  const n=Math.ceil(Buffer.byteLength(json)/4)*4
  const buf=Buffer.alloc(n+28+36,32)
  ;[0x46546c67,2,buf.length,n,0x4e4f534a].forEach((v,i)=>buf.writeUInt32LE(v,4*i))
  buf.write(json,20)
  buf.writeUInt32LE(36,20+n)
  buf.writeUInt32LE(0x004e4942,24+n)
  return buf
}
const ok=audit(glb())
assert.equal(ok.triangles,1)
assert.equal(ok.errors.length,0)
assert.match(ok.warnings[0],/NORMAL/)
assert.throws(()=>audit(glb().subarray(0,20)))
data.extensionsRequired=['KHR_draco_mesh_compression']
data.materials=[{normalTexture:{index:0,texCoord:1}}]
data.meshes[0].primitives[0].material=0
data.accessors[0].count=6
const failed=audit(glb())
for(const message of [/декодер/,/TEXCOORD_1/,/accessor/,/источника/])
  assert.match(failed.errors.join(' '),message)
assert.match(failed.warnings.join(' '),/TANGENT/)
console.log('PASS GLB audit, bounds, decoder, UV, normals and tangents')
