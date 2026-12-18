import { THREE as T,disposeObject } from '../engine/src/index'

// Reject dependencies outside the local file before GLTFLoader can request them.
async function localGLB(file){
  const head=new DataView(await file.slice(0,20).arrayBuffer())
  if(head.getUint32(0,true)!==0x46546c67||head.getUint32(4,true)!==2||
    head.getUint32(16,true)!==0x4e4f534a)throw Error('Нужен файл GLB 2.0')
  const json=JSON.parse(await file.slice(20,20+head.getUint32(12,true)).text())
  if([...(json.buffers??[]),...(json.images??[])].some(item=>item.uri&&!/^data:/i.test(item.uri)))
    throw Error('Упакуй изображения и буферы внутрь GLB')
  if(json.extensionsRequired?.some(e=>/draco|meshopt|basisu/i.test(e)))
    throw Error('Экспортируй без Draco, Meshopt и KTX2')
}

export function modelStudio(app){
  const {scene,controls,camera}=app
  const root=new T.Group()
  const floor=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshStandardMaterial({color:0x5e5952,roughness:.72}))
  floor.rotation.x=-Math.PI/2
  floor.receiveShadow=true
  scene.add(floor,root)
  const wet=app.addReflector({width:1,depth:1,kind:'wet',strength:0})
  const base=new T.Mesh(new T.TorusKnotGeometry(.8,.24,224,40,2,3),new T.MeshStandardMaterial({
    metalness:.94,roughness:.22,color:0xe9aa72}))
  base.castShadow=base.receiveShadow=true
  root.add(base)
  let current,settings,materials=new Map(),extent
  function place(){
    const bounds=new T.Box3().setFromObject(root)
    const center=bounds.getCenter(new T.Vector3())
    extent=Math.max(.01,bounds.getSize(new T.Vector3()).length())
    floor.scale.setScalar(extent*8)
    floor.position.set(center.x,bounds.min.y-.0005*extent,center.z)
    wet.mesh.scale.setScalar(extent*8)
    wet.mesh.position.set(center.x,bounds.min.y,center.z)
    controls.maxPolarAngle=Math.PI*.495
    view(0)
    materials.clear()
    root.traverse(o=>{
      for(const m of [o.material].flat())if(m?.isMeshStandardMaterial)materials.set(m,m.roughness)
    })
  }
  function view(i){
    const target=new T.Box3().setFromObject(root).getCenter(new T.Vector3())
    controls.target.copy(target)
    camera.position.copy(target).add(new T.Vector3(Math.sin(.42+i*Math.PI/2),.36,Math.cos(.42+i*Math.PI/2)).multiplyScalar(extent))
    controls.update()
    app.fit(root,1.05)
  }
  function apply(s){
    const {power,fill,softness,reflections:environment,fogDensity,azimuth,elevation}=s
    app.setLighting({power,fill,softness,environment,fogDensity,
      ...(settings?.azimuth!==azimuth?{azimuth}:{}),...(settings?.elevation!==elevation?{elevation}:{})})
    settings={...s}
    materials.forEach((value,m)=>m.roughness=Math.min(1,value*s.roughness))
    wet.strength=s.wet
    wet.roughness=s.blur
  }
  place()
  return {view,apply,refit:()=>app.fit(root,1.05),async load(file){
    await localGLB(file)
    const url=URL.createObjectURL(file)
    try{
      const model=await app.loadModel(url,{fit:false})
      if(new T.Box3().setFromObject(model.root).isEmpty()){
        model.dispose()
        throw Error('В файле нет видимой геометрии')
      }
      if(current)current.dispose()
      else disposeObject(base)
      current=model
      root.add(model.root)
      place()
      apply(settings)
    }finally{URL.revokeObjectURL(url)}
  }}
}
