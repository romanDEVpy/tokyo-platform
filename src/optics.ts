import * as T from 'three'
import { type WebGPURenderer } from 'three/webgpu'
import { Fn, If, abs, clamp, dot, exp, float, fract, length, mat3, max, mix, normalize, sRGBTransferOETF, select, smoothstep, step, texture, textureLoad, vec2, vec3, vec4 } from 'three/tsl'
import { sunDir, summerSun, nose, trainLength } from './daylight'
import { transit, reveal, collapse } from './transit'
import { createTimeFrontTSL } from './chronology'
import { createShallowsTSL, reflectionView } from './water'
import { ripples } from './waterline'
import { gpuReady, uploadCanvases } from './startup'
import type { AgeMaps } from './patina'
import type { createAvatar } from './avatar'
import { avatarShadowPass } from './avatarShadow'
import { avatarFade } from './avatarFade'
import { createPasses, HALTON, makeTarget } from '../engine/src/passes'

type World={scene:T.Scene,sun:T.DirectionalLight}
export function optics(renderer:WebGPURenderer, camera:T.PerspectiveCamera, current:World, future:World, weather:AgeMaps,avatar?:ReturnType<typeof createAvatar>) {
  const useRG11B10=renderer.hasFeature('rg11b10ufloat-renderable')
  const {
    frame,linearZ,rays,px,projScale,jitterNDC,cameraWorld,sunDirU,shadowTex,worldToSun,abandoned,
    toSRGB,hasMotionU,previous,timeU,motionU,exposureU,sunUV,deltaU,still,transitU,rtUV,stNode,
    fragCoord,noise,point,contact,quad,lod0,volume,sceneHDR,blurTex,sampleBilateralVolume,
    expose,sunlight,shoulder,size,project,projectShadows,resolve,combine
  }=createPasses(camera,useRG11B10,current.sun.shadow.map!.depthTexture!,sunDir,{
    softenOcclusion: avatar && ((world,a,b)=>avatar.softenOcclusion(world,a,b)),
    previousPosition(world,deltaU,abandoned){
      const prior=(avatar?avatar.previousPosition(world):world).toVar()
      const onCar=abandoned.lessThan(.5)
        .and(abs(world.x.add(5.99)).lessThan(1.55))
        .and(world.z.lessThan(nose))
        .and(world.z.greaterThan(nose.sub(trainLength)))
        .and(world.y.greaterThan(-.9))
        .and(world.y.lessThan(3.99))
      If(onCar,()=>{prior.z.subAssign(transit.velocity.mul(deltaU))})
      return prior
    }
  })
  const flooded=makeTarget(useRG11B10,false,true)
  const present=makeTarget(useRG11B10,false,true)
  const ruins=makeTarget(useRG11B10,false,true)

  const player=avatar?.root
  const drawAvatarShadow=avatar && avatarShadowPass(renderer,avatar,shadowTex,worldToSun)
  const fade=player && avatarFade(renderer,camera,player)
  const reflected=reflectionView(weather.bank,useRG11B10)
  const dryTex=texture(frame.texture)
  const water=quad(createShallowsTSL({
    st:stNode(),point,depth:textureLoad(linearZ.texture),contact,rtUV,cameraWorld,projScale,sunDir:sunDirU,shadowTex,worldToSun,
    time:timeU,erosion:weather.erosion,bank:weather.bank,waves:weather.waves,steps:ripples,
    trackMirror:reflected.trackMirror,puddleMirror:reflected.puddleMirror,
    stationProbe:future.scene.environment!,dry:dryTex
  }))

  const floodedTex=texture(flooded.texture)
  const film=quad(Fn(()=>{
    const st=stNode()
    const lens=st.mul(2).sub(1)
    const r2=dot(lens,lens)
    const warped=lens.mul(float(.935).add(r2.mul(.032)))
    const u=warped.mul(.5).add(.5).toVar()
    const ca=warped.mul(r2).mul(float(.00037).add(motionU.mul(.00014))).toVar()
    const night=transitU.y
    const pulse=float(0).toVar()
    If(transitU.x.greaterThan(0),()=>{
      const beat=transitU.x.sub(reveal)
      const snap=transitU.x.sub(collapse)
      const age=select(beat.greaterThan(6),snap,beat)
      const source=select(sunUV.z.greaterThan(.04),clamp(sunUV.xy,vec2(-.3),vec2(1.3)),vec2(.5))
      const radial=u.sub(source)
      const r=length(radial.mul(vec2(px.y.div(px.x),1)))
      const wave=r.sub(age.mul(2.76)).mul(11)
      pulse.assign(smoothstep(-.16,.012,age).mul(exp(max(0,age).mul(-6.8))))
      const shell=exp(abs(wave).negate()).mul(smoothstep(-.04,.06,age)).mul(smoothstep(.27,.82,age).oneMinus())
      u.addAssign(radial.mul(shell).mul(.024).add(lens.mul(pulse).mul(.011)).sub(lens.mul(transitU.z).mul(.008)))
      ca.addAssign(radial.mul(shell).mul(.008).add(lens.mul(pulse).mul(.003)))
    })
    const uvRT=rtUV(u)
    const centerSample=sceneHDR.sample(uvRT).level(lod0)
    const pixel=vec3(
      sceneHDR.sample(rtUV(u.add(ca))).level(lod0).r,
      centerSample.g,
      sceneHDR.sample(rtUV(u.sub(ca))).level(lod0).b
    ).toVar()
    const p=point(u).toVar()
    If(hasMotionU.greaterThan(.5),()=>{pixel.assign(expose(u,p,pixel))})
    If(abandoned.lessThan(.5),()=>{pixel.assign(contact(pixel,u,p))})
    const flare=blurTex[0].sample(uvRT).level(lod0).rgb.mul(.25)
      .add(blurTex[1].sample(uvRT).level(lod0).rgb.mul(.23))
      .add(blurTex[2].sample(uvRT).level(lod0).rgb.mul(.22))
      .add(blurTex[3].sample(uvRT).level(lod0).rgb.mul(.3))
      .add(blurTex[4].sample(uvRT).level(lod0).rgb.mul(.35))
    const beam=sampleBilateralVolume(u,p.z.negate())
    const voidMask=float(0).toVar()
    If(night.greaterThan(0),()=>{
      const view=normalize(vec3(mat3(cameraWorld).mul(p)))
      const center=normalize(sunDirU.add(vec3(.041,.061,.03).mul(transitU.z)))
      voidMask.assign(night.mul(smoothstep(.099,.143,length(view.sub(center)).div(max(.001,transitU.z))).oneMinus()))
    })
    const bloomGain=float(.105).add(night.mul(.046)).sub(abandoned.mul(.042))
    const beamTint=mix(vec3(float(1).sub(abandoned.mul(.18))),vec3(.42,.17,.074).mul(transitU.z),night)
    pixel.addAssign(float(1).sub(voidMask.mul(.94)).mul(flare.mul(bloomGain).add(beam.mul(beamTint))))
    pixel.addAssign(night.oneMinus().mul(sunlight(u)).mul(mix(vec3(1),vec3(.71,1.26,2.1),abandoned)).add(vec3(.19,.154,.102).mul(pulse)))
    pixel.mulAssign(float(1).sub(float(.204).sub(abandoned.mul(.095)).mul(r2)))
    const tone=shoulder(pixel.mul(exposureU)).toVar()
    const luma=dot(tone,vec3(.23,.69,.08))
    tone.assign(mix(vec3(luma),tone,mix(.868,1.086,abandoned)))
    tone.mulAssign(mix(vec3(1),mix(vec3(.78,.996,1.17),vec3(1.014,1.005,.978),smoothstep(.03,.55,luma)),abandoned))
    tone.addAssign(vec3(.0015,.006,.012).add(vec3(.006,.012,.013).mul(abandoned)).mul(smoothstep(0,.32,luma).oneMinus()))
    const linearOut=max(tone,vec3(0))
    const depth=select(abandoned.greaterThan(.5),floodedTex.sample(uvRT).level(lod0).a,max(1,p.z.negate()))
    const srgbOut:any=sRGBTransferOETF(linearOut)
    const encoded:any=select(toSRGB.greaterThan(.5),srgbOut,linearOut)
    const grain=noise(fragCoord().add(fract(timeU.mul(13)).mul(243))).sub(.5)
    const finalRGB=encoded.add(grain.mul(float(.025).sub(luma.mul(.012)).sub(abandoned.mul(.009))))
    return vec4(finalRGB,depth)
  })())

  const crossing=quad(createTimeFrontTSL(
    stNode(),rtUV,present.texture,ruins.texture,weather.erosion,transit.age,timeU
  ))

  let taaFrame=0, taaLastEra=-1

  function renderWorld(world:World,output:T.RenderTarget|null) {
    const after=world===future
    const singleEra=output===null
    const eraId=after?1:0
    const resetTAA=!singleEra || taaLastEra!==eraId
    sunDirU.value.copy(after?summerSun:sunDir)
    shadowTex.value=world.sun.shadow.map!.depthTexture!
    worldToSun.value.copy(world.sun.shadow.matrix)
    abandoned.value=after?1:0
    drawAvatarShadow?.(after)
    // During a fade, leave the VRM in its shadow scene until the
    // unobstructed station has been drawn from this same viewpoint.
    const fading=avatar && player?.visible && fade && avatar.opacity<1
    if(player && !fading)world.scene.add(player)
    transitU.value.copy(after?still:transit.field.value)
    exposureU.value=after?1.15:1.08
    toSRGB.value=output===null?1:0
    const pe=camera.projectionMatrix.elements
    const moved=project()
    projectShadows()
    hasMotionU.value=moved||(!after&&transit.running&&transit.velocity.value!==0)?1:0

    let jx=0, jy=0
    if(singleEra){
      const [hx,hy]=HALTON[taaFrame&7]
      jx=hx*2*px.value.x
      jy=hy*2*px.value.y
      pe[8]=jx; pe[9]=jy
      taaFrame++
    }
    jitterNDC.value.set(jx,jy)
    renderer.setRenderTarget(frame)
    renderer.render(world.scene,camera)
    pe[8]=0; pe[9]=0
    if(after)reflected.draw(renderer,world.scene,camera,timeU.value)
    if(fading){
      // Finish the unobstructed background before the VRM changes depth,
      // so even AO, water and shafts fade with the character.
      finish(after,fade.background)
      world.scene.add(player)
      pe[8]=jx; pe[9]=jy
      renderer.setRenderTarget(frame)
      try{fade.drawPlayer(world.scene)}finally{pe[8]=0; pe[9]=0}
    }
    finish(after,output,resetTAA)
    taaLastEra=singleEra?eraId:-1
    if(fading)fade.composite(avatar.opacity)
  }

  function finish(after:boolean,output:T.RenderTarget|null,resetTAA=false){
    resolve(renderer)
    if(after){
      renderer.setRenderTarget(flooded)
      water.render(renderer)
    }
    renderer.setRenderTarget(rays)
    volume.render(renderer)
    combine(renderer,after?flooded:frame,output===null,resetTAA)
    renderer.setRenderTarget(output)
    film.render(renderer)
  }

  return {
    resize(w:number,h:number,scale:number) {
      const width=Math.ceil(w*scale), height=Math.ceil(h*scale)
      renderer.setSize(width,height,false)
      size(width,height)
      for(const rt of [present,ruins,flooded])rt.setSize(width,height)
      fade?.background.setSize(width,height)
      taaLastEra=-1
      reflected.track.setSize(Math.ceil(width*.75),Math.ceil(height*.75))
      reflected.puddle.setSize(Math.ceil(width*.54),Math.ceil(height*.54))
    },
    async prepare(progress:(step:number)=>void){
      renderer.setRenderTarget(frame)
      const canvases=uploadCanvases(renderer,current.scene)
      // Warm up the VRM shaders even though the initial FPS view hides it.
      const visible=player?.visible
      if(player){
        player.visible=true
        current.scene.add(player)
      }
      await renderer.compileAsync(current.scene,camera)
      if(player)future.scene.add(player)
      await renderer.compileAsync(future.scene,camera)
      if(player)player.visible=!!visible
      renderer.setRenderTarget(null)
      await canvases
      progress(1)
      renderWorld(current,present)
      await gpuReady(renderer)
      progress(2)
      renderWorld(future,ruins)
      await gpuReady(renderer)
      progress(3)
      // Prime the fade target and both output formats during loading.
      if(fade){
        renderer.setRenderTarget(fade.background)
        film.render(renderer)
        renderer.setRenderTarget(ruins)
        fade.composite(1)
      }
      renderer.setRenderTarget(null)
      crossing.render(renderer)
      fade?.composite(1)
      previous.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      await gpuReady(renderer)
    },
    draw(t:number,motion:number){
      deltaU.value=t-timeU.value
      timeU.value=t
      motionU.value=motion
      const age=transit.age.value
      if(age===0||age===1) renderWorld(age===0?current:future,null)
      else{
        renderWorld(current,present)
        renderWorld(future,ruins)
        renderer.setRenderTarget(null)
        crossing.render(renderer)
      }
      previous.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    }
  }
}
