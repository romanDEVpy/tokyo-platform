import * as T from 'three'
import { planar } from './reflections'
import { PMREMGenerator, WebGPURenderer } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { pool } from './water'
import { lights } from './lighting'
import { createFilm } from './film'
export { T as THREE }

export type Point = [number,number,number]
export type Preset = 'sunset' | 'daylight' | 'blueHour' | 'studio'
export type Quality = 'cinema' | 'balanced' | 'lite'
export interface Look {
  exposure:number
  bloom:number
  shafts:number
  flare:number
  saturation:number
  contrast:number
  warmth:number
  distortion:number
  aberration:number
  grain:number
  vignette:number
  ao:number
  motionBlur:boolean
}
export interface Options {
  preset?:Preset
  quality?:Quality|'auto'
  backend?:'auto'|'webgpu'|'webgl2'
  look?:Partial<Look>
  position?:Point
  target?:Point
  fov?:number
  reversedDepthBuffer?:boolean
  orbit?:boolean
  maxPixels?:number
  shadowRadius?:number
  autoStart?:boolean
  transparent?:boolean
  onError?:(error:Error)=>void
}
export interface Model {
  root:T.Group
  gltf:GLTF
  mixer:T.AnimationMixer
  dispose():void
}
export interface WaterOptions {
  width:number
  depth:number
  position?:Point
  color?:T.ColorRepresentation
  ripple?:number
}
export interface Water {
  mesh:T.Mesh
  dispose():void
}
export interface Lighting {
  azimuth?:number
  elevation?:number
  power?:number
  color?:T.ColorRepresentation
  fill?:number
  fogDensity?:number
  fogColor?:T.ColorRepresentation
  environment?:number
  softness?:number
}
export interface ReflectorOptions {
  width:number
  depth:number
  position?:Point
  rotation?:Point
  kind?:'mirror'|'wet'
  strength?:number
  roughness?:number
  resolutionScale?:number
}
export interface Reflector extends Water {
  strength:number
  roughness:number
}
export interface Engine {
  readonly canvas:HTMLCanvasElement
  readonly scene:T.Scene
  readonly camera:T.PerspectiveCamera
  readonly renderer:WebGPURenderer
  readonly backend:'webgpu'|'webgl2'
  readonly quality:Quality
  readonly controls:OrbitControls|null
  readonly sun:T.DirectionalLight
  readonly look:Look
  addWater(options:WaterOptions):Water
  addReflector(options:ReflectorOptions):Reflector
  setLighting(options:Lighting):void
  captureEnvironment(position:Point,options?:{size?:128|256|512,exclude?:T.Object3D[],near?:number,far?:number}):void
  clearCapture():void
  setPreset(name:Preset):void
  setShadowBounds(center:Point,radius:number):void
  loadEnvironment(url:string,background?:boolean):Promise<void>
  loadModel(url:string,options?:{fit?:boolean,animate?:boolean,shadows?:boolean}):Promise<Model>
  fit(object:T.Object3D,padding?:number):void
  pick(clientX:number,clientY:number,root?:T.Object3D):T.Intersection|null
  onFrame(fn:(delta:number,time:number)=>void):()=>void
  render(delta?:number):void
  resize():void
  resetHistory():void
  start():void
  pause():void
  dispose():Promise<void>
}

/**
 * Combine static, single-material sibling meshes without changing the inputs.
 * The resulting mesh lives in their parent's local space and shares their material.
 */
export function mergeStatic(meshes:readonly T.Mesh[]):T.Mesh {
  if(!meshes.length)throw Error('Expected at least one mesh')
  const first=meshes[0]
  const geometries:T.BufferGeometry[]=[]
  try{
    for(const mesh of meshes){
      if(mesh.parent!==first.parent || mesh.material!==first.material || Array.isArray(mesh.material)
        || mesh.castShadow!==first.castShadow || mesh.receiveShadow!==first.receiveShadow
        || mesh.children.length || mesh.morphTargetInfluences || mesh instanceof T.SkinnedMesh
        || mesh instanceof T.InstancedMesh || mesh instanceof T.BatchedMesh){
        throw Error('Expected static siblings with one common material and matching shadows')
      }
      if(mesh.matrixAutoUpdate)mesh.updateMatrix()
      if(mesh.matrix.determinant()<0)throw Error('Mirrored transforms cannot be merged')
      const geo=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone()
      geometries.push(geo)
      geo.applyMatrix4(mesh.matrix)
    }
    const combined=mergeGeometries(geometries)
    if(!combined)throw Error('Incompatible geometry attributes')
    const result=new T.Mesh(combined,first.material)
    result.castShadow=first.castShadow
    result.receiveShadow=first.receiveShadow
    return result
  }finally{geometries.forEach(g=>g.dispose())}
}

// Only resources explicitly owned by the instance or by a loaded model are freed.
export function disposeObject(root:T.Object3D):void {
  const resources=new Set<{dispose():void}>()
  const images=new Set<ImageBitmap>()
  root.traverse(node=>{
    const mesh=node as T.Mesh
    if(mesh.geometry)resources.add(mesh.geometry)
    if((mesh as T.InstancedMesh).isInstancedMesh)resources.add(mesh as T.InstancedMesh)
    if((mesh as T.SkinnedMesh).skeleton)resources.add((mesh as T.SkinnedMesh).skeleton)
    if((node as T.DirectionalLight).shadow)resources.add((node as T.DirectionalLight).shadow!)
    for(const material of [mesh.material].flat()){
      if(!material)continue
      resources.add(material)
      for(const value of Object.values(material)){
        if(value instanceof T.Texture){
          resources.add(value)
          if(typeof ImageBitmap!=='undefined' && value.image instanceof ImageBitmap)images.add(value.image)
        }
      }
    }
  })
  root.removeFromParent()
  resources.forEach(resource=>resource.dispose())
  images.forEach(image=>image.close())
}

export async function createEngine(host:HTMLElement,options:Options={}):Promise<Engine>{
  if(options.preset && !['sunset','daylight','studio','blueHour'].includes(options.preset))
    throw Error('Unknown preset')
  const canvas=document.createElement('canvas')
  canvas.style.cssText='display:block;width:100%;height:100%'
  const coarse=window.matchMedia('(pointer:coarse)').matches
  const requested=options.quality && options.quality!=='auto'?options.quality:coarse?'balanced':'cinema'
  const pixelBudget=options.maxPixels??(requested==='cinema'?3500000:1250000)
  if(!(pixelBudget>=1 && Number.isFinite(pixelBudget)))throw RangeError('maxPixels must be positive')
  const renderer=new WebGPURenderer({
    canvas,reversedDepthBuffer:options.reversedDepthBuffer??false,forceWebGL:options.backend==='webgl2',powerPreference:'high-performance',
    alpha:!!options.transparent,antialias:requested==='lite'||!!options.transparent
  })
  try {await renderer.init()}catch(cause){
    await renderer.dispose().catch(()=>{})
    throw new Error('Unable to initialize WebGPU or WebGL 2',{cause})
  }
  const backend=(renderer.backend as {isWebGPUBackend?:boolean}).isWebGPUBackend?'webgpu':'webgl2'
  if(options.backend==='webgpu' && backend!=='webgpu'){
    await renderer.dispose()
    throw Error('WebGPU was requested but is unavailable')
  }
  const quality=backend==='webgl2'||options.transparent?'lite':requested
  const maxPixels=quality==='lite' && !options.maxPixels?850000:pixelBudget
  const scene=new T.Scene()
  const camera=new T.PerspectiveCamera(options.fov??48,1,.04,500)
  camera.coordinateSystem=renderer.coordinateSystem
  if(renderer.reversedDepthBuffer)Object.assign(camera,{_reversedDepth:true})
  camera.updateProjectionMatrix()
  camera.position.fromArray(options.position??[4,2.4,6])
  const target=new T.Vector3().fromArray(options.target??[0,1,0])
  camera.lookAt(target)
  const controls=options.orbit?new OrbitControls(camera,canvas):null
  if(controls){
    controls.enableDamping=true
    controls.target.copy(target)
    controls.update()
  }
  const sun=new T.DirectionalLight()
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  const rig=lights(scene,sun,quality==='cinema'?2048:quality==='lite'?768:1024)
  const look:Look={exposure:1.08,bloom:.105,shafts:.9,flare:.65,grain:.013,vignette:.14,
    contrast:1,warmth:0,distortion:0,aberration:0,saturation:.97,ao:1,motionBlur:true,...options.look}
  const film=quality==='lite'?null:createFilm(renderer,camera,scene,sun,quality==='balanced')
  if(film)renderer.outputColorSpace=T.LinearSRGBColorSpace
  else renderer.toneMapping=T.ACESFilmicToneMapping
  function resetHistory(){film?.reset()}
  let probe:T.RenderTarget|undefined
  function clearCapture(){
    if(!probe)return
    scene.environment=rig.current()
    probe.dispose()
    probe=undefined
    resetHistory()
  }
  function setPreset(name:Preset){
    clearCapture()
    rig.apply(name)
    if(options.transparent)scene.background=null
    resetHistory()
  }
  setPreset(options.preset??'sunset')
  rig.aim(target.toArray(),options.shadowRadius??18)
  const models=new Set<Model>()
  const pools=new Set<Water>()
  const mirrors=new Map<Reflector,ReturnType<typeof planar>>()
  function hidden<R>(objects:T.Object3D[],fn:()=>R){
    const visible=[...new Set(objects)].filter(o=>o.visible)
    visible.forEach(o=>o.visible=false)
    try{return fn()}finally{visible.forEach(o=>o.visible=true)}
  }
  const surfaces=()=>Array.from(pools,w=>w.mesh)
  const callbacks=new Set<(dt:number,t:number)=>void>()
  const ray=new T.Raycaster()
  let running=false, visible=true, disposed=false, time=0, last=0, raf=0
  let width=0,height=0,envRevision=0
  function resize(){
    if(disposed)return
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w||!h){width=height=0;return}
    const ratio=Math.min(window.devicePixelRatio||1,quality==='cinema'?1.75:1.25,
      Math.sqrt(maxPixels/(w*h)),4096/Math.max(w,h))
    const x=Math.max(1,Math.floor(w*ratio)),y=Math.max(1,Math.floor(h*ratio))
    camera.aspect=w/h
    camera.updateProjectionMatrix()
    if(width===x && height===y)return
    width=x;height=y
    renderer.setSize(x,y,false)
    film?.resize(x,y)
  }
  function fit(object:T.Object3D,padding=1.2){
    const bounds=new T.Box3().setFromObject(object)
    if(bounds.isEmpty())return
    const sphere=bounds.getBoundingSphere(new T.Sphere())
    const radius=Math.max(sphere.radius,.001)
    const half=camera.getEffectiveFOV()*Math.PI/360
    const angle=Math.min(half,Math.atan(Math.tan(half)*camera.aspect))
    const distance=Math.max(1,padding)*radius/Math.sin(angle)
    const direction=camera.getWorldDirection(new T.Vector3())
    camera.position.copy(sphere.center).addScaledVector(direction,-distance)
    camera.near=Math.max(.0001,radius/300)
    camera.far=Math.max(500,distance+radius*30)
    camera.updateProjectionMatrix()
    camera.lookAt(sphere.center)
    controls?.target.copy(sphere.center)
    controls?.update()
    rig.aim(sphere.center.toArray(),radius*1.6)
    resetHistory()
  }
  async function loadModel(url:string,{fit:frame=true,animate=true,shadows=true}={}):Promise<Model>{
    if(disposed)throw Error('Engine disposed')
    const gltf=await new GLTFLoader().loadAsync(url)
    const root=gltf.scene
    if(disposed){disposeObject(root);throw Error('Engine disposed during model load')}
    if(shadows)root.traverse(o=>{if((o as T.Mesh).isMesh)o.castShadow=o.receiveShadow=true})
    const mixer=new T.AnimationMixer(root)
    if(animate && gltf.animations.length)mixer.clipAction(gltf.animations[0]).play()
    const model:Model={root,gltf,mixer,dispose(){
      if(!models.delete(model))return
      mixer.stopAllAction()
      mixer.uncacheRoot(root)
      disposeObject(root)
      resetHistory()
    }}
    models.add(model)
    scene.add(root)
    if(frame)fit(root)
    resetHistory()
    return model
  }
  async function loadEnvironment(url:string,background=true){
    if(disposed)throw Error('Engine disposed')
    const id=++envRevision
    const texture=await new HDRLoader().loadAsync(url)
    if(disposed||id!==envRevision){texture.dispose();return}
    clearCapture()
    rig.environment(texture,background)
    if(options.transparent)scene.background=null
    resetHistory()
  }
  function render(delta=0){
    if(disposed||!width||!height)return
    time+=delta
    models.forEach(m=>m.mixer.update(delta))
    callbacks.forEach(fn=>fn(delta,time))
    if(disposed)return
    controls?.update(delta)
    const active=[...mirrors].filter(([m])=>m.mesh.visible && m.strength>0)
    if(active.length)hidden(surfaces(),()=>{for(const [,m] of active)m.draw(renderer,scene,camera)})
    if(film)film.draw(time,delta,look)
    else {
      renderer.toneMappingExposure=look.exposure
      renderer.render(scene,camera)
    }
  }
  function pause(){
    running=false
    sync()
  }
  function fail(error:unknown){
    if(disposed)return
    pause()
    if(options.onError)options.onError(error instanceof Error?error:new Error(String(error)))
    else console.error(error)
  }
  renderer.onDeviceLost=()=>fail(Error('Graphics device lost. Recreate this viewport.'))
  function tick(now:number){
    raf=0
    try {render(last?Math.min(.1,(now-last)/1000):0)}catch(e){fail(e);return}
    last=now
    schedule()
  }
  function schedule(){
    if(!raf && !disposed && running && visible && width && height && !document.hidden)
      raf=requestAnimationFrame(tick)
  }
  function sync(){
    cancelAnimationFrame(raf)
    raf=last=0
    resetHistory()
    schedule()
  }
  const observer=new ResizeObserver(()=>{resize();schedule()})
  const visibility=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
    visible=entries[entries.length-1].isIntersecting
    sync()
  })
  host.appendChild(canvas)
  resize()
  observer.observe(canvas)
  visibility?.observe(canvas)
  document.addEventListener('visibilitychange',sync)
  window.addEventListener('resize',resize)
  function start(){if(!disposed && !running){running=true;sync()}}
  if(options.autoStart!==false)start()
  return {
    scene,camera,sun,controls,renderer,canvas,look,backend,quality,
    start,pause,render,resize,fit,resetHistory,setPreset,setShadowBounds:rig.aim,loadModel,loadEnvironment,
    setLighting(settings){
      rig.adjust(settings)
      if(probe)scene.environment=probe.texture
      if(options.transparent)scene.background=null
      resetHistory()
    },
    clearCapture,
    captureEnvironment(position,{size=256,exclude=[],near=.04,far=camera.far}={}){
      if(disposed)throw Error('Engine disposed')
      const filter=new PMREMGenerator(renderer)
      const prev=scene.environment
      try{
        scene.environment=rig.current()
        const next=hidden([...surfaces(),...exclude],()=>filter.fromScene(scene,0,near,far,{
          position:new T.Vector3(...position),size
        }))
        scene.environment=next.texture
        probe?.dispose()
        probe=next
        resetHistory()
      }catch(error){scene.environment=prev;throw error}
      finally{filter.dispose()}
    },
    addReflector(options){
      const scale=options.resolutionScale??(quality==='cinema'?.75:.45)
      if(!(scale>0&&scale<=1&&options.width>0&&options.depth>0))throw RangeError('Invalid reflector dimensions')
      const plane=planar(options,scale)
      const {mesh}=plane
      const surface:Reflector={mesh,
        get strength(){return plane.strength.value},
        set strength(v){plane.strength.value=T.MathUtils.clamp(v,0,1);mesh.visible=v>0},
        get roughness(){return plane.roughness.value},
        set roughness(v){plane.roughness.value=T.MathUtils.clamp(v,0,1)},
        dispose(){
          if(!pools.delete(surface))return
          mirrors.delete(surface)
          disposeObject(mesh)
          resetHistory()
        }
      }
      surface.strength=surface.strength
      surface.roughness=surface.roughness
      scene.add(mesh)
      mirrors.set(surface,plane)
      pools.add(surface)
      return surface
    },
    addWater(options){
      const {mesh,time}=pool(options,quality==='cinema'?.75:.45)
      scene.add(mesh)
      const update=(_:number,t:number)=>{time.value=t}
      callbacks.add(update)
      const water:Water={mesh,dispose(){
        if(!pools.delete(water))return
        callbacks.delete(update)
        disposeObject(mesh)
        resetHistory()
      }}
      pools.add(water)
      return water
    },
    onFrame(fn){callbacks.add(fn);return ()=>{callbacks.delete(fn)}},
    pick(x,y,root=scene){
      const rect=canvas.getBoundingClientRect()
      if(disposed||!rect.width||!rect.height||x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return null
      camera.updateWorldMatrix(true,false)
      root.updateWorldMatrix(true,true)
      ray.setFromCamera(new T.Vector2((x-rect.left)*2/rect.width-1,1-(y-rect.top)*2/rect.height),camera)
      return ray.intersectObject(root,true)[0]??null
    },
    async dispose(){
      if(disposed)return
      disposed=true
      pause()
      ++envRevision
      observer.disconnect()
      visibility?.disconnect()
      document.removeEventListener('visibilitychange',sync)
      window.removeEventListener('resize',resize)
      controls?.dispose()
      callbacks.clear()
      pools.forEach(w=>w.dispose())
      models.forEach(m=>m.dispose())
      film?.dispose()
      clearCapture()
      rig.dispose()
      scene.clear()
      canvas.remove()
      await renderer.dispose()
    }
  }
}

/** Opt-in element for static HTML, CMS embeds and component frameworks. */
export function defineViewer(name='koenji-viewer'):void {
  if(customElements.get(name))return
  customElements.define(name,class extends HTMLElement {
    static observedAttributes=['src','preset','environment','transparent','quality','orbit']
    private generation=0
    private viewport=document.createElement('div')
    private status=document.createElement('slot')
    private active?:Engine
    get engine(){return this.active}
    constructor(){
      super()
      const shadow=this.attachShadow({mode:'open'})
      const style=document.createElement('style')
      style.textContent=':host{display:block;position:relative;height:360px}div{width:100%;height:100%}slot{position:absolute;inset:0;display:grid;place-items:center}slot[hidden]{display:none}'
      this.status.setAttribute('role','status')
      shadow.append(style,this.viewport,this.status)
    }
    connectedCallback(){this.queue()}
    attributeChangedCallback(){if(this.isConnected)this.queue()}
    disconnectedCallback(){
      ++this.generation
      void this.active?.dispose()
      this.active=undefined
    }
    private queue(){
      const id=++this.generation
      queueMicrotask(()=>{if(id===this.generation)void this.open(id)})
    }
    private async open(id:number){
      const previous=this.active
      this.active=undefined
      this.status.hidden=false
      this.status.textContent='Загрузка 3D…'
      const fail=(error:Error)=>{
        if(this.generation!==id)return
        this.status.hidden=false
        this.status.textContent='Не удалось открыть 3D-сцену'
        this.dispatchEvent(new CustomEvent('koenji-error',{detail:error}))
      }
      try{
        await previous?.dispose()
        if(id!==this.generation)return
        const src=this.getAttribute('src')
        if(!src)throw Error('Missing model src')
        const preset=this.getAttribute('preset')??'studio'
        const quality=this.getAttribute('quality')??'auto'
        if(!['studio','sunset','daylight','blueHour'].includes(preset))throw Error('Unknown preset')
        if(!['cinema','balanced','lite','auto'].includes(quality))throw Error('Unknown quality')
        const app=await createEngine(this.viewport,{
          preset:preset as Preset,quality:quality as Quality|'auto',autoStart:false,
          orbit:this.hasAttribute('orbit'),transparent:this.hasAttribute('transparent'),onError:fail
        })
        if(id!==this.generation){await app.dispose();return}
        this.active=app
        const env=this.getAttribute('environment')
        const [model]=await Promise.all([app.loadModel(src),env?app.loadEnvironment(env):undefined])
        if(id!==this.generation)return
        app.render()
        app.start()
        this.status.hidden=true
        this.dispatchEvent(new CustomEvent('koenji-ready',{detail:{app,model}}))
      }catch(error){
        if(this.generation!==id)return
        void this.active?.dispose()
        this.active=undefined
        fail(error instanceof Error?error:new Error(String(error)))
      }
    }
  })
}

const baseRoughness=new WeakMap<T.MeshStandardMaterial,number>()

/** Apply a v1 studio JSON profile. Station light multipliers are translated
 * to the generic sunset rig. The caller chooses which surfaces may change. */
export function applyStudioProfile(app:Engine,profile:unknown,
  targets:{root?:T.Object3D,floor?:Reflector}={}):void {
  const data=profile as {mode:string,version:number,settings:Record<string,unknown>}
  if(!data || data.version!==1 || !['station','model'].includes(data.mode) || !data.settings)
    throw Error('Expected a Koenji Studio v1 profile')
  const s=data.settings
  function read(key:string,min:number,max:number):number{
    const n=s[key]
    if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw Error('Invalid setting '+key)
    return n
  }
  const station=data.mode==='station'
  const next:Look={
    contrast:read('contrast',.6,1.4),warmth:read('warmth',-1,1),distortion:read('distortion',0,1),
    aberration:read('aberration',0,.0015),saturation:read('saturation',0,2),grain:read('grain',0,.06),
    flare:read('flare',0,2),vignette:read('vignette',0,.42),bloom:read('bloom',0,.45),
    shafts:read('shafts',0,2),exposure:read('exposure',.15,3),ao:read('ao',0,1),
    motionBlur:s.motionBlur!==false
  }
  const light:Lighting={
    power:read('power',0,station?3:12)*(station?5.1:1),fill:read('fill',0,3)*(station?1.04:1),
    environment:read('reflections',0,3)*(station?.73:1),
    fogDensity:read('fogDensity',0,.045),softness:read('softness',0,6),
    azimuth:station?145.5:read('azimuth',-180,180),elevation:station?14.15:read('elevation',1,89)
  }
  const fov=read('fov',28,92),roughness=read('roughness',.1,2),wet=read('wet',0,1),blur=read('blur',0,1)
  Object.assign(app.look,next)
  app.camera.fov=fov
  app.camera.updateProjectionMatrix()
  app.setLighting(light)
  if(targets.floor){
    targets.floor.strength=wet
    targets.floor.roughness=blur
  }
  targets.root?.traverse(o=>{
    for(const m of [(o as T.Mesh).material].flat()){
      if(!(m instanceof T.MeshStandardMaterial))continue
      if(!baseRoughness.has(m))baseRoughness.set(m,m.roughness)
      m.roughness=Math.min(1,baseRoughness.get(m)!*roughness)
    }
  })
}
