// Adapted from Kōenji Station, Copyright (c) 2026 norio, MIT.
import * as T from 'three'
import { NodeMaterial, QuadMesh, type WebGPURenderer } from 'three/webgpu'
import {
  Fn, If, Loop, abs, atan, clamp, cos, cross, dot, exp, float, floor, fract, inverseSqrt, ivec2,
  length, mat2, max, min, mix, normalize, pow, round,
  screenCoordinate, select, sin, smoothstep, step, texture, textureLoad, uniform,
  uv, vec2, vec3, vec4, viewportSize
} from 'three/tsl'

export function makeTarget(useRG11B10:boolean, depthBuffer=false, alpha=false) {
  const rg11=!alpha && useRG11B10
  return new T.RenderTarget(1,1,{
    depthBuffer,samples:0,
    format:rg11?T.RGBFormat:T.RGBAFormat,
    type:rg11?T.UnsignedInt101111Type:T.HalfFloatType
  })
}

// 8-sample Halton (2, 3) sub-pixel jitter sequence centered in [-0.5, +0.5] px.
export const HALTON:readonly [number,number][]=[
  [.5-1/2, .5-1/3],
  [.5-1/4, .5-2/3],
  [.5-3/4, .5-1/9],
  [.5-1/8, .5-4/9],
  [.5-5/8, .5-7/9],
  [.5-3/8, .5-2/9],
  [.5-7/8, .5-5/9],
  [.5-1/16, .5-8/9],
]


type Hooks = {
  softenOcclusion?: (world:any, a:number, b:number)=>any
  previousPosition?: (world:any, delta:any, grade:any)=>any
}

// All framebuffers, uniform values and history belong to one viewport.
// Input is scene-linear HDR with WebGPU depth. Units are metres.
export function createPasses(camera:T.PerspectiveCamera, useRG11B10:boolean,
  depth:T.DepthTexture, sunDir:T.Vector3, hooks:Hooks={}, compact=false) {
  const frame=makeTarget(useRG11B10,true,true)
  frame.depthTexture=new T.DepthTexture(1,1,T.FloatType)
  const taaHistory=[makeTarget(useRG11B10),makeTarget(useRG11B10)]
  // Resolve scene depth once into a 1x R32F linear view-depth buffer (-p.z)
  // so AO, SSR, TRAA, shafts and motion blur share one format and skip per-tap unprojection.
  const linearZ=new T.RenderTarget(1,1,{
    depthBuffer:false,samples:0,format:T.RedFormat,type:T.FloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter
  })
  // Half-resolution AO target storing [ao, linearZ] for depth-aware bilateral upsampling.
  const aoRT=new T.RenderTarget(1,1,{
    depthBuffer:false,samples:0,format:T.RGFormat,type:T.HalfFloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter
  })
  // Quarter-resolution volumetric shafts target storing [shaftRGB, linearZ] for bilateral upsampling.
  const rays=new T.RenderTarget(1,1,{
    depthBuffer:false,samples:0,format:T.RGBAFormat,type:T.HalfFloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter
  })
  const blur=Array.from({length:5},()=>makeTarget(useRG11B10))

  const px=uniform(new T.Vector2())
  const res=uniform(new T.Vector2(1,1))
  const maxCoord=uniform(new T.Vector2(0,0))
  const aoRes=uniform(new T.Vector2(1,1))
  const aoMaxCoord=uniform(new T.Vector2(0,0))
  const raysRes=uniform(new T.Vector2(1,1))
  const raysMaxCoord=uniform(new T.Vector2(0,0))
  const projScale=uniform(new T.Vector2(1,1))
  const unproject=uniform(camera.projectionMatrixInverse)
  const jitterNDC=uniform(new T.Vector2(0,0))
  const taaResetU=uniform(1)
  const cameraWorld=uniform(camera.matrixWorld)
  const sunDirU=uniform(sunDir.clone())
  const shadowTex=texture(depth)
  const worldToSun=uniform(new T.Matrix4())
  const abandoned=uniform(0)
  const toSRGB=uniform(1)

  const downTexel=uniform(new T.Vector2())
  const downFrame=texture(frame.texture)

  const sunStartU=uniform(new T.Vector3())
  const viewToSunU=uniform(new T.Matrix3())
  const sunDirViewU=uniform(new T.Vector3())
  const sunMat3=new T.Matrix3(), camMat3=new T.Matrix3(), currentVP=new T.Matrix4()
  const hasMotionU=uniform(1)

  const previous=new T.Matrix4(), screenSun=new T.Vector3()
  const timeU=uniform(0)
  const motionU=uniform(0)
  const exposureU=uniform(1.08)
  const sunUV=uniform(screenSun)
  const previousView=uniform(previous)
  const deltaU=uniform(0)
  const still=new T.Vector4(-1,0,0,0)
  const transitU=uniform(still.clone())

  const rtUV=(u:any)=>vec2(u.x,u.y.oneMinus())
  const stNode=()=>vec2(uv().x,uv().y.oneMinus())
  const fragCoord=()=>vec2(screenCoordinate.x,viewportSize.y.sub(screenCoordinate.y))
  const noise=(p:any)=>fract(fract(dot(p,vec2(.06711056,.00583715))).mul(52.9829189))

  const readLinearZ=(u:any)=>{
    const c=clamp(floor(vec2(u.x,u.y.oneMinus()).mul(res)),vec2(0),maxCoord)
    return textureLoad(linearZ.texture,ivec2(c)).r
  }

  const point=Fn(([u]:[any])=>{
    const d=readLinearZ(u)
    return vec3(u.mul(2).sub(1).mul(projScale).mul(d),d.negate())
  })

  const ambientOcclusion=Fn(([u,p]:[any,any])=>{
    const out=float(1).toVar()
    const pz=p.z.negate()
    If(pz.lessThanEqual(40),()=>{
      const c0=floor(vec2(u.x,u.y.oneMinus()).mul(res)).toVar()
      const baseProj=u.mul(2).sub(1).mul(projScale).toVar()
      const projStep=px.mul(2).mul(projScale).toVar()
      const tapDelta=(off:any)=>{
        const cc=clamp(c0.add(vec2(off.x,off.y.negate())),vec2(0),maxCoord)
        const z=textureLoad(linearZ.texture,ivec2(cc)).r
        return vec3(baseProj.add(off.mul(projStep)).mul(z).sub(p.xy),pz.sub(z))
      }
      const a=tapDelta(vec2(1,0))
      const b=tapDelta(vec2(-1,0)).negate()
      const c=tapDelta(vec2(0,1))
      const d=tapDelta(vec2(0,-1)).negate()
      const dx=select(abs(a.z).lessThan(abs(b.z)),a,b)
      const dy=select(abs(c.z).lessThan(abs(d.z)),c,d)
      // Materialize before the loop so TSL doesn't emit the four normal
      // reconstruction taps inside every horizon sample.
      const normal=normalize(cross(dx,dy)).toVar()
      const angle=noise(fragCoord()).mul(6.283)
      const dir=vec2(cos(angle),sin(angle)).toVar()
      const occ=float(0).toVar()
      const rScaled=min(128,float(.38).div(pz.mul(px.y))).mul(1/324).toVar()
      const turn=mat2(-.73737,.67549,-.67549,-.73737)
      Loop(18,({i})=>{
        const t=float(i).add(.5)
        const off=round(dir.mul(float(1.5).add(rScaled.mul(t).mul(t))))
        const v=tapDelta(off)
        const dist2=dot(v,v)
        const horizon=max(0,dot(normal,v).mul(inverseSqrt(max(dist2,1e-8))).sub(.075))
        occ.addAssign(horizon.mul(max(0,float(1).sub(dist2.mul(3)))))
        dir.assign(turn.mul(dir))
      })
      const ao=clamp(float(1).sub(occ.mul(.128)),.34,1)
      const world=cameraWorld.mul(vec4(p,1)).xyz
      out.assign(hooks.softenOcclusion?mix(ao,1,hooks.softenOcclusion(world,.85,.78)):ao)
    })
    return out
  })

  const sampleBilateralAO=Fn(([u,pz]:[any,any])=>{
    const f=vec2(u.x,u.y.oneMinus()).mul(aoRes).sub(.5)
    const base=floor(f)
    const frac=clamp(f.sub(base),vec2(0),vec2(1))
    const invDepth=float(1).div(max(pz,.15))
    const sumAO=float(0).toVar()
    const sumW=float(0).toVar()
    const accum=(ox:number,oy:number,sw:any)=>{
      const ic=ivec2(clamp(base.add(vec2(ox,oy)),vec2(0),aoMaxCoord))
      const s=textureLoad(aoRT.texture,ic)
      const dz=abs(s.g.sub(pz)).mul(invDepth)
      const w=sw.div(float(.002).add(dz.mul(dz).mul(180)))
      sumAO.addAssign(s.r.mul(w))
      sumW.addAssign(w)
    }
    const fx=frac.x, fy=frac.y, ifx=fx.oneMinus(), ify=fy.oneMinus()
    accum(0,0,ifx.mul(ify))
    accum(1,0,fx.mul(ify))
    accum(0,1,ifx.mul(fy))
    accum(1,1,fx.mul(fy))
    return sumAO.div(sumW)
  })

  const contact=Fn(([pixel,u,p]:[any,any,any])=>{
    const luma=dot(pixel,vec3(.33))
    const out=pixel.toVar()
    const pz=p.z.negate()
    If(luma.lessThan(1).and(pz.lessThanEqual(40)),()=>{
      const ao=sampleBilateralAO(u,pz)
      out.assign(pixel.mul(mix(ao,1,smoothstep(.35,1,luma))))
    })
    return out
  })

  function quad(fragmentNode:any) {
    const material=new NodeMaterial()
    material.depthTest=false
    material.depthWrite=false
    material.fog=false
    material.fragmentNode=fragmentNode
    return new QuadMesh(material)
  }

  const lod0=float(0)
  // Linearise scene depth once into a 1x R32F texture (-viewZ).
  const resolveZ=quad(Fn(()=>{
    const z=texture(frame.depthTexture!,uv()).r
    const h=unproject.mul(vec4(0,0,z,1))
    return vec4(h.z.negate().div(h.w),0,0,1)
  })())

  // Half-resolution 18-tap horizon AO pass storing [ao, linearZ].
  const aoPass=quad(Fn(()=>{
    const u=stNode()
    const p=point(u)
    const ao=ambientOcclusion(u,p)
    return vec4(ao,p.z.negate(),0,1)
  })())

  // Volumetric shafts pass
  const volume=quad(Fn(()=>{
    const p=point(stNode())
    const len=length(p)
    const d=min(39,len)
    const viewLocal=p.div(max(len,.0001))
    const samples=compact?16:32
    const stepSun:any=vec3(viewToSunU.mul(viewLocal)).mul(d.div(samples))
    const u=sunStartU.add(stepSun.mul(noise(fragCoord()))).toVar()
    const lit=float(0).toVar()
    Loop(samples,()=>{
      const cmp:any=shadowTex.sample(u.xy).compare(u.z)
      lit.addAssign(cmp)
      u.addAssign(stepSun)
    })
    const phase=float(1).div(float(.056).add(max(0,float(1).sub(dot(viewLocal,sunDirViewU)))))
    const fog=lit.div(samples).mul(d).mul(float(.00052).add(phase.mul(.0004)))
    return vec4(mix(vec3(1,.557,.187),vec3(.94,.98,.89),abandoned).mul(fog),p.z.negate())
  })())

  // Bloom downsample passes (separate first-stage threshold to avoid per-tap branch on levels 1..4)
  const makeBlur=(threshold:boolean)=>quad(Fn(()=>{
    const baseUV=uv()
    const tap=(offset:any)=>{
      const raw=downFrame.sample(baseUV.add(offset.mul(downTexel))).level(lod0).rgb
      return threshold?max(min(raw,vec3(9)).sub(.69),vec3(0)):raw
    }
    const total=tap(vec2(0)).mul(4).toVar()
    for(const [dx,dy] of [[1,-1],[1,1],[-1,-1],[-1,1]]){
      total.addAssign(tap(vec2(dx*.95,dy*.95)).mul(2).add(tap(vec2(dx*2.16,dy*2.16))))
    }
    return vec4(total.div(16),1)
  })())
  const blurFirst=makeBlur(true)
  const blurNext=makeBlur(false)

  const sceneHDR=texture(frame.texture)
  const taaCurTex=texture(frame.texture)
  const taaHistTex=texture(taaHistory[0].texture)
  const blurTex=blur.map(rt=>texture(rt.texture))

  // Use the same object motion for history lookup and shutter blur.
  const previousClip=Fn(([world]:[any])=>{
    const prior=hooks.previousPosition?.(world,deltaU,abandoned) ?? world
    return previousView.mul(vec4(prior,1))
  })

  // TRAA resolve pass: 3x3 closest-depth dilation + object velocity +
  // 5-tap Catmull-Rom history + Reinhard/YCoCg variance clipping.
  const toYCoCg=(c:any)=>{
    const co=c.r.sub(c.b)
    const t=c.b.add(co.mul(.5))
    const cg=c.g.sub(t)
    const y=t.add(cg.mul(.5))
    return vec3(y,co,cg)
  }
  const fromYCoCg=(ycc:any)=>{
    const t=ycc.x.sub(ycc.z.mul(.5))
    const g=ycc.z.add(t)
    const b=t.sub(ycc.y.mul(.5))
    const r=b.add(ycc.y)
    return max(vec3(r,g,b),vec3(0))
  }
  const tonemapTAA=(c:any)=>{
    const l=dot(c,vec3(.2126,.7152,.0722))
    return c.div(float(1).add(max(l,0)))
  }
  const untonemapTAA=(c:any)=>{
    const l=dot(c,vec3(.2126,.7152,.0722))
    return c.div(max(float(1).sub(l),.001))
  }
  const sampleHistoryCatmullRom=(uvRT:any)=>{
    const pos=uvRT.mul(res)
    const tc1=floor(pos.sub(.5)).add(.5)
    const f=pos.sub(tc1)
    const f2=f.mul(f), f3=f2.mul(f)
    const w0=f2.sub(f3.mul(.5)).sub(f.mul(.5))
    const w1=f3.mul(1.5).sub(f2.mul(2.5)).add(1)
    const w3=f3.mul(.5).sub(f.mul(.5))
    const w2=float(1).sub(w0).sub(w1).sub(w3)
    const w12=w1.add(w2)
    const tc0=tc1.sub(1).mul(px)
    const tc3=tc1.add(2).mul(px)
    const tc12=tc1.add(w2.div(w12)).mul(px)
    const s0=taaHistTex.sample(vec2(tc12.x,tc0.y)).level(lod0).rgb.mul(w12.x.mul(w0.y))
    const s1=taaHistTex.sample(vec2(tc0.x,tc12.y)).level(lod0).rgb.mul(w0.x.mul(w12.y))
    const s2=taaHistTex.sample(vec2(tc12.x,tc12.y)).level(lod0).rgb.mul(w12.x.mul(w12.y))
    const s3=taaHistTex.sample(vec2(tc3.x,tc12.y)).level(lod0).rgb.mul(w3.x.mul(w12.y))
    const s4=taaHistTex.sample(vec2(tc12.x,tc3.y)).level(lod0).rgb.mul(w12.x.mul(w3.y))
    const norm=w12.x.mul(w0.y).add(w0.x.mul(w12.y)).add(w12.x.mul(w12.y)).add(w3.x.mul(w12.y)).add(w12.x.mul(w3.y))
    return max(s0.add(s1).add(s2).add(s3).add(s4).div(norm),vec3(0))
  }
  const taaPass=quad(Fn(()=>{
    const u=stNode()
    const c0=clamp(floor(vec2(u.x,u.y.oneMinus()).mul(res)),vec2(0),maxCoord)
    const loadCur=(ic:any)=>taaCurTex.sample(vec2(ic).add(.5).mul(px)).level(lod0).rgb
    const centerRaw=loadCur(c0)
    const out=centerRaw.toVar()
    If(taaResetU.lessThan(.5),()=>{
      const m1=vec3(0).toVar()
      const m2=vec3(0).toVar()
      const bestD=float(1e9).toVar()
      const bestOff=vec2(0).toVar()
      for(let oy=-1;oy<=1;oy++){
        for(let ox=-1;ox<=1;ox++){
          const c=clamp(c0.add(vec2(ox,oy)),vec2(0),maxCoord)
          const d=textureLoad(linearZ.texture,ivec2(c)).r
          If(d.lessThan(bestD),()=>{
            bestD.assign(d)
            bestOff.assign(vec2(ox,-oy))
          })
          const cYCC=toYCoCg(tonemapTAA(loadCur(c)))
          m1.addAssign(cYCC)
          m2.addAssign(cYCC.mul(cYCC))
        }
      }
      const mean=m1.div(9)
      const sigma=pow(max(m2.div(9).sub(mean.mul(mean)),vec3(0)),vec3(.5))
      const cMin=mean.sub(sigma.mul(1.25))
      const cMax=mean.add(sigma.mul(1.25))

      const dilatedU=u.add(bestOff.mul(px))
      const ndcUnj=dilatedU.mul(2).sub(1).sub(jitterNDC)
      const pView=vec3(ndcUnj.mul(projScale).mul(bestD),bestD.negate())
      const before=previousClip(cameraWorld.mul(vec4(pView,1)).xyz)
      const prevUVHit=before.xy.div(max(before.w,.0001)).mul(.5).add(.5)
      const jitterUV=jitterNDC.mul(.5)
      const vel=dilatedU.sub(jitterUV).sub(prevUVHit)
      const histUV=u.sub(vel)
      const inBounds=histUV.x.greaterThan(0).and(histUV.y.greaterThan(0)).and(histUV.x.lessThan(1)).and(histUV.y.lessThan(1)).and(before.w.greaterThan(.01))
      If(inBounds,()=>{
        const histRGB=sampleHistoryCatmullRom(rtUV(histUV))
        const histYCC=clamp(toYCoCg(tonemapTAA(histRGB)),cMin,cMax)
        const curYCC=toYCoCg(tonemapTAA(centerRaw))
        const motionPx=length(vel.div(px))
        const alpha=mix(.08,.22,clamp(motionPx.mul(.25),0,1))
        const blended=mix(histYCC,curYCC,alpha)
        out.assign(untonemapTAA(fromYCoCg(blended)))
      })
    })
    return vec4(out,1)
  })())

  const sampleBilateralVolume=Fn(([u,pz]:[any,any])=>{
    const f=vec2(u.x,u.y.oneMinus()).mul(raysRes).sub(.5)
    const base=floor(f)
    const frac=clamp(f.sub(base),vec2(0),vec2(1))
    const invDepth=float(1).div(max(pz,.5))
    const sumRGB=vec3(0).toVar()
    const sumW=float(0).toVar()
    const accum=(ox:number,oy:number,sw:any)=>{
      const ic=ivec2(clamp(base.add(vec2(ox,oy)),vec2(0),raysMaxCoord))
      const s=textureLoad(rays.texture,ic)
      const dz=abs(s.a.sub(pz)).mul(invDepth)
      const w=sw.div(float(.004).add(dz.mul(dz).mul(120)))
      sumRGB.addAssign(s.rgb.mul(w))
      sumW.addAssign(w)
    }
    const fx=frac.x, fy=frac.y, ifx=fx.oneMinus(), ify=fy.oneMinus()
    accum(0,0,ifx.mul(ify))
    accum(1,0,fx.mul(ify))
    accum(0,1,ifx.mul(fy))
    accum(1,1,fx.mul(fy))
    return sumRGB.div(sumW)
  })

  // Camera film pass
  const expose=Fn(([u,pos,center]:[any,any,any])=>{
    const before=previousClip(cameraWorld.mul(vec4(pos,1)).xyz)
    const velocity=u.sub(before.xy.div(before.w).mul(.5).add(.5))
    const smear=velocity.mul(min(.72,float(.006).div(max(.001,deltaU)))).toVar()
    const extent=length(smear.div(px))
    const out=center.toVar()
    If(extent.greaterThanEqual(1).and(before.w.greaterThanEqual(.01)),()=>{
      smear.mulAssign(min(1,float(11).div(extent)))
      const sum=vec3(0).toVar()
      const n=float(0).toVar()
      const invPosZ=float(1).div(pos.z.negate())
      Loop(7,({i})=>{
        const q=u.add(smear.mul(float(i).sub(3).mul(.16667)))
        const w=smoothstep(.01,.15,abs(readLinearZ(q).mul(invPosZ).sub(1))).oneMinus()
        sum.addAssign(sceneHDR.sample(rtUV(q)).level(lod0).rgb.mul(w))
        n.addAssign(w)
      })
      out.assign(mix(center,sum.div(max(n,1)),smoothstep(1,3.5,extent).mul(.76)))
    })
    return out
  })

  const skyDepth=uniform(392)
  const sunlight=Fn(([u]:[any])=>{
    const out=vec3(0).toVar()
    If(sunUV.z.greaterThanEqual(.01).and(max(abs(sunUV.x.sub(.5)),abs(sunUV.y.sub(.5))).lessThanEqual(.49)),()=>{
      const amount=float(0).toVar()
      for(let i=0;i<5;i++){
        const tap=vec2(Math.cos(i*1.257)*.004,Math.sin(i*1.257)*.004)
        const d=readLinearZ(sunUV.xy.add(tap))
        amount.addAssign(step(skyDepth,d).mul(.2))
      }
      const r=u.sub(sunUV.xy).mul(vec2(px.y.div(px.x),1))
      const l=length(r)
      const a=atan(r.y,r.x)
      const star=pow(abs(cos(a.mul(5).add(.325))),68).mul(exp(l.mul(-47)))
      const ghost=u.sub(.5).add(sunUV.xy.sub(.5).mul(.64))
      const gl=length(ghost)
      const ring=smoothstep(.048,.072,gl).mul(smoothstep(.072,.085,gl).oneMinus())
      const halo=vec3(1,.462,.104).mul(exp(l.mul(-4.9)).mul(.128).add(exp(l.mul(-24)).mul(.52))).add(vec3(1,.77,.47).mul(star).mul(3.4))
      out.assign(halo.add(vec3(.002,.003,.001).mul(ring)).mul(amount))
    })
    return out
  })

  const shoulder=Fn(([xIn]:[any])=>{
    const x0=max(xIn.sub(.004),vec3(0))
    const y=dot(x0,vec3(.24,.68,.08))
    const x=mix(x0,vec3(y),smoothstep(1,4,y).mul(.09))
    const f=x.mul(x.mul(2.46).add(.04)).div(x.mul(x.mul(2.43).add(.76)).add(.147))
    return clamp(f,0,1)
  })


  function size(width:number,height:number){
      px.value.set(1/width,1/height)
      res.value.set(width,height)
      maxCoord.value.set(width-1,height-1)
      const aoW=Math.ceil(width/2), aoH=Math.ceil(height/2)
      aoRes.value.set(aoW,aoH)
      aoMaxCoord.value.set(aoW-1,aoH-1)
      aoRT.setSize(aoW,aoH)
      for(const rt of [frame,linearZ,...taaHistory])rt.setSize(width,height)
      const raysW=Math.ceil(width/4), raysH=Math.ceil(height/4)
      raysRes.value.set(raysW,raysH)
      raysMaxCoord.value.set(raysW-1,raysH-1)
      rays.setSize(raysW,raysH)
      blur.forEach((rt,i)=>rt.setSize(Math.max(1,width>>(i+1)),Math.max(1,height>>(i+1))))
  }

  function project(){
    projScale.value.set(camera.projectionMatrixInverse.elements[0],camera.projectionMatrixInverse.elements[5])
    // Precompute view-space sun projection and motion flag once on CPU (unjittered).
    screenSun.copy(sunDirU.value).transformDirection(camera.matrixWorldInverse)
    sunDirViewU.value.copy(screenSun)
    const depth=-screenSun.z
    screenSun.applyMatrix4(camera.projectionMatrix).multiplyScalar(.5).addScalar(.5)
    screenSun.z=depth
    currentVP.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    let moved=false
    for(let i=0;i<16;i++)if(currentVP.elements[i]!==previous.elements[i]){moved=true;break}
    return moved
  }

  function projectShadows(){
    sunStartU.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(worldToSun.value)
    sunStartU.value.y=1-sunStartU.value.y
    sunMat3.setFromMatrix4(worldToSun.value)
    camMat3.setFromMatrix4(camera.matrixWorld)
    viewToSunU.value.multiplyMatrices(sunMat3,camMat3)
    const ve=viewToSunU.value.elements
    ve[1]=-ve[1];ve[4]=-ve[4];ve[7]=-ve[7]
  }

  function resolve(renderer:WebGPURenderer){
    renderer.setRenderTarget(linearZ)
    resolveZ.render(renderer)
    renderer.setRenderTarget(aoRT)
    aoPass.render(renderer)
  }

  let taaIndex=0
  function combine(renderer:WebGPURenderer,rawRadiance:T.RenderTarget,temporal:boolean,resetTAA:boolean){
    let radiance=rawRadiance
    if(temporal){
      const histSrc=taaHistory[taaIndex]
      const histDst=taaHistory[1-taaIndex]
      taaCurTex.value=rawRadiance.texture
      taaHistTex.value=histSrc.texture
      taaResetU.value=resetTAA?1:0
      renderer.setRenderTarget(histDst)
      taaPass.render(renderer)
      taaIndex=1-taaIndex
      radiance=histDst
    }
    sceneHDR.value=radiance.texture
    let src=radiance
    for(const rt of blur) {
      downTexel.value.set(1/src.width,1/src.height)
      downFrame.value=src.texture
      renderer.setRenderTarget(rt)
      ;(src===radiance?blurFirst:blurNext).render(renderer)
      src=rt
    }
  }

  function dispose(){
    for(const target of [frame,linearZ,aoRT,rays,...taaHistory,...blur])target.dispose()
    for(const pass of [resolveZ,aoPass,volume,blurFirst,blurNext,taaPass]){
      (pass.material as NodeMaterial).dispose()
    }
  }

  return {
    frame,linearZ,rays,px,projScale,jitterNDC,cameraWorld,sunDirU,shadowTex,worldToSun,abandoned,
    toSRGB,hasMotionU,previous,timeU,motionU,exposureU,sunUV,deltaU,still,transitU,rtUV,stNode,
    fragCoord,noise,point,contact,quad,lod0,volume,sceneHDR,blurTex,sampleBilateralVolume,
    expose,sunlight,shoulder,skyDepth,size,project,projectShadows,resolve,combine,dispose
  }
}
