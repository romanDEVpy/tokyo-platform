import * as T from 'three'
import type { Preset, Point } from './index'

const profiles = {
  sunset: {dir:[.55,.245,-.8], color:0xffbc82, power:5.1, ground:0x796256, horizon:0xffce98, zenith:0x5886bf, fill:1.04},
  daylight: {dir:[.729,1,.534], color:0xfff6e3, power:3.85, ground:0x989585, horizon:0xd9eeff, zenith:0x447fce, fill:1.45},
  blueHour: {dir:[-.6,.38,-.55], color:0x8dbbff, power:1.47, ground:0x312c43, horizon:0x7d80ae, zenith:0x17274f, fill:.86},
  studio: {dir:[-.7,.93,.8], color:0xfff3df, power:3.1, ground:0x95969f, horizon:0xc2c5ca, zenith:0x7b8496, fill:1.38}
}

export function lights(scene:T.Scene, sun:T.DirectionalLight, size:number){
  const fill=new T.HemisphereLight()
  scene.add(sun,sun.target,fill)
  sun.castShadow=true
  sun.shadow.mapSize.set(size,size)
  sun.shadow.radius=1.6
  sun.shadow.bias=-.00015
  const direction=new T.Vector3()
  let radius=18
  let sky:T.DataTexture|undefined
  let custom:T.Texture|undefined
  let showCustom=false
  function aim(at:Point,extent:number) {
    radius=Math.max(.001,extent)
    sun.target.position.fromArray(at)
    sun.position.copy(direction).multiplyScalar(radius*2).add(sun.target.position)
    const cam=sun.shadow.camera
    Object.assign(cam,{left:-radius,right:radius,top:radius,bottom:-radius,near:radius*.01,far:radius*4})
    cam.updateProjectionMatrix()
    sun.shadow.normalBias=radius*.00065
    sun.shadow.needsUpdate=true
  }
  function apply(name:Preset) {
    const profile=profiles[name]
    direction.fromArray(profile.dir).normalize()
    aim(sun.target.position.toArray(),radius)
    sun.color.setHex(profile.color)
    sun.intensity=profile.power
    fill.color.setHex(profile.zenith)
    fill.groundColor.setHex(profile.ground)
    fill.intensity=profile.fill
    const horizon=new T.Color(profile.horizon)
    const w=512,h=256
    const data=new Uint16Array(w*h*4)
    const dir=new T.Vector3(), rgb=new T.Color()
    const half=T.DataUtils.toHalfFloat
    for(let j=0;j<h;j++){
      const lat=Math.PI*((j+.5)/h-.5)
      const y=Math.sin(lat), r=Math.cos(lat)
      for(let i=0;i<w;i++){
        const a=((i+.5)/w-.5)*Math.PI*2
        dir.set(r*Math.cos(a),y,r*Math.sin(a))
        const dist=dir.distanceTo(direction)
        rgb.copy(horizon).lerp(y>0?fill.color:fill.groundColor,Math.pow(Math.abs(y),.6))
        if(name!=='studio'){
          const glare=.028/(dist*dist+.015)+Math.exp(-dist*dist*3600)*12
          const gain=glare*profile.power*.5
          rgb.r+=sun.color.r*gain;rgb.g+=sun.color.g*gain;rgb.b+=sun.color.b*gain
        }else if(y>0 && Math.abs(dir.z)<.43 && Math.abs(dir.x)>.58)rgb.multiplyScalar(4)
        const k=(j*w+i)*4
        data[k]=half(rgb.r);data[k+1]=half(rgb.g);data[k+2]=half(rgb.b);data[k+3]=half(1)
      }
    }
    sky?.dispose()
    sky=new T.DataTexture(data,w,h,T.RGBAFormat,T.HalfFloatType)
    sky.mapping=T.EquirectangularReflectionMapping
    sky.minFilter=sky.magFilter=T.LinearFilter
    sky.colorSpace=T.LinearSRGBColorSpace
    sky.needsUpdate=true
    scene.background=showCustom && custom ? custom:sky
    scene.environment=custom??sky
    scene.environmentIntensity=.73
    scene.fog=name==='studio'?null:new T.FogExp2(horizon,.0076)
  }
  function environment(texture:T.Texture,background:boolean){
    custom?.dispose()
    custom=texture
    showCustom=background
    texture.mapping=T.EquirectangularReflectionMapping
    scene.environment=texture
    scene.background=background?texture:sky!
  }
  return {apply,aim,environment,dispose(){
    custom?.dispose()
    sky?.dispose()
    sun.shadow.dispose()
    scene.remove(sun,sun.target,fill)
  }}
}
