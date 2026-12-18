// Adapted from Kōenji Station, Copyright (c) 2026 norio, MIT.
import * as T from 'three'
import { type WebGPURenderer, type NodeMaterial } from 'three/webgpu'
import { Fn, If, dot, float, fract, max, mix, sRGBTransferOETF, smoothstep, uniform, vec3, vec4 } from 'three/tsl'
import { createPasses, HALTON } from './passes'
import type { Look } from './index'

export function createFilm(renderer:WebGPURenderer, camera:T.PerspectiveCamera,
  scene:T.Scene, sun:T.DirectionalLight, compact:boolean) {
  // Lights only get a shadow atlas after a lit mesh is rendered. Empty
  // scenes must work too, including while a model is being downloaded.
  const placeholder=new T.DepthTexture(1,1)
  placeholder.compareFunction=T.LessEqualCompare
  const p=createPasses(camera,renderer.hasFeature('rg11b10ufloat-renderable'),placeholder,
    sun.position.clone().normalize(),{},compact)
  const { quad,stNode,rtUV,sceneHDR,blurTex,point,lod0,timeU,exposureU }=p
  const bloom=uniform(0), shafts=uniform(0), grain=uniform(0), vignette=uniform(0)
  const saturation=uniform(1), flare=uniform(0), occlusion=uniform(1)
  const contrast=uniform(1), warmth=uniform(0), distortion=uniform(0), aberration=uniform(0)
  const film=quad(Fn(()=>{
    const lens=stNode().mul(2).sub(1), r2=dot(lens,lens)
    const warp=lens.mul(distortion.mul(r2.mul(.032).sub(.065)).add(1))
    const u=warp.mul(.5).add(.5), coords=rtUV(u), pos=point(u).toVar()
    const rgb=sceneHDR.sample(coords).level(lod0).rgb.toVar()
    If(aberration.greaterThan(0),()=>{
      const shift=warp.mul(r2).mul(aberration)
      rgb.r.assign(sceneHDR.sample(rtUV(u.add(shift))).level(lod0).r)
      rgb.b.assign(sceneHDR.sample(rtUV(u.sub(shift))).level(lod0).b)
    })
    if(!compact)If(p.hasMotionU.greaterThan(.5),()=>{rgb.assign(p.expose(u,pos,rgb))})
    rgb.assign(mix(rgb,p.contact(rgb,u,pos),occlusion))
    const glow=vec3(0).toVar()
    const weights=[.25,.23,.22,.30,.35]
    blurTex.forEach((tex,i)=>glow.addAssign(tex.sample(coords).level(lod0).rgb.mul(weights[i])))
    rgb.addAssign(glow.mul(bloom))
    If(shafts.greaterThan(0),()=>{rgb.addAssign(p.sampleBilateralVolume(u,pos.z.negate()).mul(shafts))})
    rgb.addAssign(p.sunlight(u).mul(flare))
    rgb.mulAssign(vec3(warmth.mul(.24).add(1),1,warmth.mul(-.27).add(1)))
    rgb.mulAssign(float(1).sub(vignette.mul(dot(lens,lens))))
    const tone=p.shoulder(rgb.mul(exposureU)).toVar()
    const luma=dot(tone,vec3(.23,.69,.08))
    tone.assign(mix(vec3(luma),tone,saturation).sub(.18).mul(contrast).add(.18))
    tone.addAssign(vec3(.0015,.006,.012).mul(smoothstep(0,.32,luma).oneMinus()))
    const noise=p.noise(p.fragCoord().add(fract(timeU.mul(13)).mul(243))).sub(.5)
    const encoded:any=sRGBTransferOETF(max(tone,vec3(0)))
    return vec4(encoded.add(noise.mul(grain)),1)
  })())
  let reset=true, index=0
  return {
    resize(w:number,h:number){p.size(w,h);reset=true},
    reset(){reset=true},
    draw(time:number,dt:number,look:Look){
      contrast.value=look.contrast
      warmth.value=look.warmth
      aberration.value=look.aberration
      distortion.value=look.distortion
      exposureU.value=look.exposure
      bloom.value=look.bloom
      grain.value=look.grain
      vignette.value=look.vignette
      occlusion.value=look.ao
      saturation.value=look.saturation
      flare.value=sun.visible?look.flare:0
      p.deltaU.value=dt
      p.timeU.value=time
      p.skyDepth.value=camera.far*.98
      p.sunDirU.value.subVectors(sun.position,sun.target.position).normalize()
      camera.updateWorldMatrix(true,false)
      p.hasMotionU.value=p.project() && !reset && look.motionBlur ? 1:0
      const pe=camera.projectionMatrix.elements
      const x=pe[8], y=pe[9]
      const [hx,hy]=HALTON[index++ & 7]
      p.jitterNDC.value.set(2*hx*p.px.value.x,2*hy*p.px.value.y)
      pe[8]+=p.jitterNDC.value.x
      pe[9]+=p.jitterNDC.value.y
      try{
        renderer.setRenderTarget(p.frame)
        renderer.render(scene,camera)
      }finally{
        pe[8]=x
        pe[9]=y
        renderer.setRenderTarget(null)
      }
      try {
        p.resolve(renderer)
        const depth=sun.shadow.map?.depthTexture
        shafts.value=0
        if(depth && sun.castShadow && sun.visible && look.shafts>0){
          p.shadowTex.value=depth
          p.worldToSun.value.copy(sun.shadow.matrix)
          p.projectShadows()
          renderer.setRenderTarget(p.rays)
          p.volume.render(renderer)
          shafts.value=look.shafts
        }
        p.combine(renderer,p.frame,true,reset)
      } finally {renderer.setRenderTarget(null)}
      film.render(renderer)
      p.previous.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      reset=false
    },
    dispose(){
      p.dispose()
      ;(film.material as NodeMaterial).dispose()
      placeholder.dispose()
    }
  }
}
