import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { clamp, cos, dot, float, mix, positionWorld, pow, reflector, sin, uniform, vec2, vec3, cameraPosition, normalize } from 'three/tsl'
import type { WaterOptions } from './index'

// The reflection is rendered from a second camera on the other side of the
// plane. Phase is tied to world space so the ripples stay put as the eye moves.
export function pool(options:WaterOptions,scale:number){
  const material=new MeshBasicNodeMaterial()
  const mesh=new T.Mesh(new T.PlaneGeometry(options.width,options.depth),material)
  mesh.rotation.x=-Math.PI/2
  mesh.position.fromArray(options.position??[0,0,0])
  const mirror=reflector({resolutionScale:scale,bounces:false})
  mesh.add(mirror.target)
  const time=uniform(0)
  const x=positionWorld.x,z=positionWorld.z
  const waves=sin(x.mul(4).add(z.mul(17)).add(time.mul(1.7)))
    .add(cos(z.mul(49).sub(x.mul(8)).sub(time.mul(1.2))).mul(.4))
    .add(sin(z.mul(106).add(x.mul(22)).add(time.mul(3))).mul(.16))
  const offset=vec2(cos(x.mul(6).add(z.mul(5)).add(time)).mul(.27),waves)
  mirror.uvNode=mirror.uvNode!.add(offset.mul(options.ripple??.004))
  const view=normalize(cameraPosition.sub(positionWorld))
  const fresnel=pow(float(1).sub(clamp(dot(view,vec3(0,1,0)),0,1)),4)
  const tint=new T.Color(options.color??0x174853)
  material.colorNode=mix(vec3(tint.r,tint.g,tint.b),mirror.rgb,fresnel.mul(.61).add(.32))
  material.fog=false
  material.addEventListener('dispose',()=>mirror.dispose())
  return {mesh,time}
}
