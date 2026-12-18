import { PMREMGenerator } from 'three/webgpu'
import { Texture } from 'three'
import { buildModel } from '../src/model'
import { batchScene,setMaxAtlasSize } from '../src/batch'
import { sectionStation } from '../src/visibility'
import { illuminate } from '../src/illumination'
import { checkTextureSupport,readTexture } from '../src/ktx'
import { loadSurfaces,scuffMap,setScuffMap } from '../src/surface'
import { prewarmCompression,compressCanvases,releaseCompression } from '../src/compress'
import { lightMaterials,loadProbes,stationFinish } from '../src/materials'
import { passingTrain } from '../src/train'
import { dust } from '../src/dust'
import { reflectionFloor } from '../src/waterline'

export async function platform(app,progress){
  const {scene,renderer,sun,camera,canvas}=app
  scene.clear()
  scene.background=scene.environment=null
  checkTextureSupport(renderer)
  setMaxAtlasSize(4096)
  const ready=prewarmCompression(renderer)
  const unused=new Set(['concrete_moss','forest_floor','rusty_metal_04'])
  const [sky,probes]=await Promise.all([readTexture('sunrise'),loadProbes(),
    loadSurfaces(n=>unused.has(n)?Promise.resolve(new Texture()):readTexture(n))])
  progress('Геометрия платформы',26)
  const model=await batchScene(await buildModel())
  progress('Материалы и вывески',48)
  await ready
  const scuffs=scuffMap()
  await compressCanvases([model],[{texture:scuffs,hint:'singleChannel',colorSpace:'linear',apply:setScuffMap}])
  lightMaterials(model,probes)
  scene.add(model)
  const filter=new PMREMGenerator(renderer)
  await illuminate(scene,renderer,sky,await sectionStation(model),filter,
    i=>progress('Свет и отражения',60+10*i),false,sun)
  filter.dispose()
  const train=await passingTrain(scene,probes)
  await releaseCompression()
  const dustTick=dust(scene,sun)
  progress('Сборка кадра',95)
  const wet=app.addReflector({width:7.6,depth:105,position:[0,.006,0],kind:'wet',strength:0,resolutionScale:.5})
  const before=scene.onBeforeRender
  let fog=.0076
  scene.onBeforeRender=function(...args){
    reflectionFloor.value=args[2]===camera?-1000:.005
    before.apply(this,args)
    scene.fog.density=fog
  }
  const views=[[2.36,9.12,-.32,-.051],[2.67,6.1,.48,-.19],[2.84,8.48,-1.11,-.03],[2.41,1.3,2.95,-.12]]
  function view(i){
    const [x,z,yaw,pitch]=views[i]
    camera.position.set(x,1.563,z)
    camera.rotation.set(pitch,yaw,0,'YXZ')
    app.resetHistory()
  }
  view(0)
  const keys=new Set()
  onkeydown=e=>{if(e.target===document.body)keys.add(e.code)}
  onkeyup=e=>keys.delete(e.code)
  onblur=()=>keys.clear()
  let drag
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    drag=[e.clientX,e.clientY,camera.rotation.x,camera.rotation.y]
  }
  canvas.onlostpointercapture=()=>drag=null
  canvas.onpointermove=e=>{
    if(!drag||!canvas.hasPointerCapture(e.pointerId))return
    const speed=1.2/canvas.clientHeight
    camera.rotation.x=Math.max(-1.3,Math.min(1.3,drag[2]+(drag[1]-e.clientY)*speed))
    camera.rotation.y=drag[3]+(drag[0]-e.clientX)*speed
  }
  let move=0
  app.onFrame((dt,t)=>{
    train(t);dustTick(t)
    const sign=move+Number(keys.has('KeyW'))-Number(keys.has('KeyS'))
    camera.position.z=Math.max(-43,Math.min(44,camera.position.z-sign*dt*2.7))
  })
  return {view,move:v=>move=v,apply(s){
    stationFinish.value.set(s.reflections,s.fill,s.roughness)
    wet.strength=s.wet
    wet.roughness=s.blur
    sun.intensity=s.power
    sun.shadow.radius=s.softness
    fog=s.fogDensity
  }}
}
