#!/usr/bin/env node
// Focused preflight for this engine's embedded glTF profile, not a full spec validator.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

function parse(bytes){
  const u=i=>bytes.readUInt32LE(i)
  if(bytes.length<20||u(0)!==0x46546c67||u(4)!==2||u(8)!==bytes.length)
    throw Error('Неверная сигнатура, версия или длина GLB 2.0')
  let gltf,bin
  for(let i=12;i<bytes.length;){
    if(i+8>bytes.length)throw Error('Обрезан заголовок блока')
    const length=u(i),type=u(i+4)
    if(length%4||i+8+length>bytes.length)throw Error('Повреждён размер блока')
    const chunk=bytes.subarray(i+8,i+8+length)
    if(i===12&&type!==0x4e4f534a)throw Error('Первый блок должен содержать JSON')
    if(type===0x4e4f534a){
      if(gltf)throw Error('Повторный JSON')
      gltf=JSON.parse(chunk.toString('utf8'))
    }
    if(type===0x004e4942){
      if(bin)throw Error('Повторный BIN')
      bin=chunk
    }
    i+=8+length
  }
  if(gltf?.asset?.version!=='2.0')throw Error('Ожидается glTF 2.0')
  return {gltf,bin}
}
function dimensions(b){
  if(b.length>=24&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a')
    return [b.readUInt32BE(16),b.readUInt32BE(20)]
  if(b.length>4&&b.readUInt16BE()===0xffd8){
    for(let i=2;i+8<b.length;){
      if(b[i++]!==255)break
      if(b[i]===255)continue
      const tag=b[i++],len=b.readUInt16BE(i)
      if(len<2||tag===0xda)break
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(tag))
        return [b.readUInt16BE(i+5),b.readUInt16BE(i+3)]
      i+=len
    }
  }
}
const natural=n=>Number.isSafeInteger(n)&&n>=0
export function audit(bytes){
  const {gltf:g,bin}=parse(bytes)
  const errors=[],warnings=[],images=[]
  const fail=s=>errors.push(s), warn=s=>warnings.push(s)
  let triangles=0,primitives=0,texels=0
  for(const name of g.extensionsRequired??[])
    if(/draco_mesh_compression|meshopt_compression|texture_basisu/.test(name))fail('Нет декодера '+name)
  for(const [i,b] of (g.buffers??[]).entries()){
    if(b.uri||i>0)fail('Нужен один встроенный BIN без URI')
    else if(!bin||!natural(b.byteLength)||b.byteLength>bin.length)fail('Буфер выходит за BIN')
  }
  for(const [i,v] of (g.bufferViews??[]).entries()){
    const offset=v.byteOffset??0
    if(v.buffer!==0||!natural(offset)||!natural(v.byteLength)||!g.buffers?.[0]||
      offset+v.byteLength>g.buffers[0].byteLength)fail('bufferView '+i+' вне буфера')
  }
  for(const [i,a] of (g.accessors??[]).entries()){
    const width=({5120:1,5121:1,5122:2,5123:2,5125:4,5126:4})[a.componentType]
    const count=({SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16})[a.type]
    if(!width||!count||!natural(a.count)||!a.count)fail('Некорректный accessor '+i)
    if(a.bufferView===undefined)continue
    const v=g.bufferViews?.[a.bufferView],offset=a.byteOffset??0,size=width*count
    if(!v||!natural(offset)||offset+(a.count-1)*(v.byteStride??size)+size>v.byteLength)
      fail('accessor '+i+' выходит за bufferView')
  }
  for(const [i,img] of (g.images??[]).entries()){
    let data
    if(img.uri?.startsWith('data:'))data=Buffer.from(img.uri.split(',')[1]??'','base64')
    else if(img.uri){fail('Внешнее изображение '+i);continue}
    else{
      const v=g.bufferViews?.[img.bufferView]
      if(!bin||!v){fail('Нет данных изображения '+i);continue}
      const start=v.byteOffset??0
      data=bin.subarray(start,start+v.byteLength)
    }
    const size=dimensions(data)
    if(!size){warn('Не прочитан размер изображения '+i+' (поддержаны PNG и JPEG)');continue}
    const [w,h]=size
    images.push({index:i,width:w,height:h})
    texels+=w*h
    if(!w||!h)fail('Нулевой размер изображения '+i)
    if(Math.max(w,h)>2048)warn('Проверь необходимость '+w+'×'+h+' у изображения '+i)
  }
  for(const [mi,mesh] of (g.meshes??[]).entries())for(const [pi,p] of mesh.primitives.entries()){
    primitives++
    const id=(mesh.name??'mesh '+mi)+' / '+pi+' — '
    const attrs=p.attributes??{},position=g.accessors?.[attrs.POSITION]
    if(!position||position.type!=='VEC3'){fail(id+'нет POSITION VEC3');continue}
    for(const [name,index] of Object.entries(attrs))
      if(g.accessors?.[index]?.count!==position.count)fail(id+'проверь '+name)
    const indices=p.indices===undefined?null:g.accessors?.[p.indices]
    if(p.indices!==undefined&&(!indices||indices.type!=='SCALAR'||![5121,5123,5125].includes(indices.componentType)))
      fail(id+'проверь индексы')
    const n=indices?.count??position.count,mode=p.mode??4
    if(mode===4){
      if(n%3)fail(id+'число элементов не кратно трём')
      triangles+=Math.floor(n/3)
    }else if(mode===5||mode===6)triangles+=Math.max(n-2,0)
    const mat=g.materials?.[p.material]
    if(p.material!==undefined&&!mat)fail(id+'материал не найден')
    if(mode>=4&&attrs.NORMAL===undefined&&!mat?.extensions?.KHR_materials_unlit)warn(id+'нет NORMAL, проверь гранёное затенение')
    if(mat?.normalTexture&&attrs.TANGENT===undefined)warn(id+'проверь швы normal map, нет TANGENT')
    const pbr=mat?.pbrMetallicRoughness
    for(const slot of [pbr?.baseColorTexture,pbr?.metallicRoughnessTexture,mat?.normalTexture,
      mat?.occlusionTexture,mat?.emissiveTexture].filter(Boolean)){
      const uv='TEXCOORD_'+(slot.extensions?.KHR_texture_transform?.texCoord??slot.texCoord??0)
      if(attrs[uv]===undefined)fail(id+'нет '+uv+' для текстуры '+slot.index)
      const t=g.textures?.[slot.index]
      if(!t||!g.images?.[t.source??t.extensions?.EXT_texture_webp?.source])fail(id+'нет источника текстуры '+slot.index)
    }
  }
  if(!primitives)fail('Нет примитивов для просмотра')
  if(triangles>150000)warn('Больше 150 тыс. треугольников, проверь LOD на телефоне')
  if(primitives>100)warn('Больше 100 примитивов, проверь группировку и инстансы')
  const rgbaMipMiB=+(texels*4*4/3/1048576).toFixed(2)
  if(rgbaMipMiB>64)warn('Более 64 МиБ текстур по оценке RGBA8 с mip-уровнями')
  return {bytes:bytes.length,triangles,primitives,materials:g.materials?.length??0,images,rgbaMipMiB,errors,warnings}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const files=process.argv.slice(2)
  if(!files.length){console.error('node tools/audit-glb.mjs model.glb [...]');process.exitCode=2}
  for(const file of files){
    try{
      const report=audit(readFileSync(file))
      console.log(JSON.stringify({file,...report},null,2))
      if(report.errors.length)process.exitCode=1
    }catch(error){console.log(JSON.stringify({file,errors:[error.message]}));process.exitCode=1}
  }
}
