import * as T from 'three'
import { MeshBasicNodeMaterial, type WebGPURenderer } from 'three/webgpu'
import { cameraPosition, dot, float, mix, normalWorld, normalize, positionWorld, pow, screenUV, sin, smoothstep, texture, uniform, vec2 } from 'three/tsl'
import type { ReflectorOptions } from './index'

// An independent prepass avoids recursive mirrors and interference with
// visibility changes made by the scene's onBeforeRender callback.
export function planar(options:ReflectorOptions, scale:number){
  const wet=options.kind==='wet'
  const mat=new MeshBasicNodeMaterial()
  mat.fog=false
  mat.transparent=true
  mat.depthWrite=false
  const mesh=new T.Mesh(new T.PlaneGeometry(options.width,options.depth),mat)
  mesh.position.fromArray(options.position??[0,0,0])
  mesh.rotation.set(...(options.rotation??[-Math.PI/2,0,0] as const))
  const rt=new T.RenderTarget(4,4,{type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter})
  const strength=uniform(options.strength??(wet?.72:1)), roughness=uniform(options.roughness??(wet?.23:0))
  const view=normalize(cameraPosition.sub(positionWorld))
  const edge=pow(float(1).sub(dot(view,normalWorld).saturate()),3)
  const x=positionWorld.x,z=positionWorld.z
  const streak=sin(x.mul(19).add(z.mul(43))).add(sin(z.mul(137).sub(x.mul(48))).mul(.44))
  const patches=sin(x.mul(3.2).add(sin(z.mul(4.5)))).add(sin(z.mul(5).sub(x.mul(2.6)))).add(streak.mul(.21))
  const coverage=mix(.14,1,smoothstep(-1.3,.3,patches))
  const coords=vec2(screenUV.x.oneMinus(),screenUV.y)
  const sample=wet?coords.add(vec2(streak.mul(.25),streak).mul(roughness).mul(.006)):coords
  mat.colorNode=texture(rt.texture,sample).level(roughness.mul(6)).rgb
  mat.opacityNode=wet?strength.mul(coverage).mul(edge.mul(.74).add(.21)):strength
  mat.addEventListener('dispose',()=>rt.dispose())
  const virtual=new T.PerspectiveCamera()
  const plane=new T.Plane(), origin=new T.Vector3(), normal=new T.Vector3(), eye=new T.Vector3()
  const forward=new T.Vector3(), clip=new T.Vector4(), far=new T.Vector4()
  const size=new T.Vector2()
  function draw(renderer:WebGPURenderer,scene:T.Scene,camera:T.PerspectiveCamera){
    mesh.updateWorldMatrix(true,false)
    mesh.getWorldPosition(origin)
    normal.set(0,0,1).transformDirection(mesh.matrixWorld)
    plane.setFromNormalAndCoplanarPoint(normal,origin)
    camera.getWorldPosition(eye)
    if(plane.distanceToPoint(eye)<=0)return
    renderer.getDrawingBufferSize(size)
    rt.setSize(Math.max(4,Math.round(size.x*scale)),Math.max(4,Math.round(size.y*scale)))
    virtual.copy(camera,false)
    Object.assign(virtual,{_reversedDepth:camera.reversedDepth})
    virtual.position.copy(eye).addScaledVector(normal,-2*plane.distanceToPoint(eye))
    virtual.up.set(0,1,0).transformDirection(camera.matrixWorld).reflect(normal)
    virtual.lookAt(camera.getWorldDirection(forward).reflect(normal).add(virtual.position))
    virtual.updateMatrixWorld()
    // Replace the near plane with the mirror in view space, accounting for
    // both GL [-1,1] and WebGPU [0,1], including reversed depth.
    plane.applyMatrix4(virtual.matrixWorldInverse)
    clip.set(...plane.normal.toArray(),plane.constant)
    const p=virtual.projectionMatrix.elements
    p[8]*=-1
    const reverse=camera.reversedDepth
    const span=renderer.coordinateSystem===T.WebGPUCoordinateSystem||reverse?1:2
    far.set(Math.sign(clip.x),Math.sign(clip.y),reverse?0:1,1)
      .applyMatrix4(virtual.projectionMatrixInverse.copy(virtual.projectionMatrix).invert())
    const d=clip.dot(far)
    if(Math.abs(d)<1e-6)return
    clip.multiplyScalar((reverse?-span:span)/d)
    p[2]=clip.x;p[6]=clip.y;p[10]=clip.z+(reverse?-1:span-1);p[14]=clip.w
    virtual.projectionMatrixInverse.copy(virtual.projectionMatrix).invert()
    const previous=renderer.getRenderTarget()
    try{renderer.setRenderTarget(rt);renderer.render(scene,virtual)}
    finally{renderer.setRenderTarget(previous)}
  }
  return {mesh,strength,roughness,draw}
}
