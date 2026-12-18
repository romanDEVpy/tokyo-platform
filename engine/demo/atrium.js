import { THREE as T, disposeObject, mergeStatic } from '../dist/koenji.js'

// This scene has no downloads. Its meshes, concrete and brushed bronze are
// generated here, independently of the engine and of the station.
export function atrium(app){
  let seed=127
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const root=new T.Group()
  app.scene.add(root)
  const stone=document.createElement('canvas')
  stone.width=stone.height=1024
  const ctx=stone.getContext('2d')
  const img=ctx.createImageData(1024,1024)
  for(let i=0;i<img.data.length;i+=4){
    const x=(i/4)%1024, y=i>>12
    const l=183+Math.sin(x*.07+Math.sin(y*.014))*3+Math.sin(x*.015+y*.03)*5+rand()*39
    img.data.set([l,l*.985,l*.953,255],i)
  }
  ctx.putImageData(img,0,0)
  for(let i=0;i<9600;i++){
    const x=rand()*1024,y=rand()*1024
    ctx.fillStyle='rgba(20,19,17,'+rand()*.45+')'
    ctx.fillRect(x,y,rand()*2,rand()*4)
  }
  for(let x=0;x<1024;x+=512)for(let y=0;y<1024;y+=256){
    ctx.fillStyle='rgba(71,54,38,'+rand()*.086+')'
    ctx.fillRect(x,y,512,256)
    ctx.strokeStyle='#746e63';ctx.lineWidth=1.6
    ctx.strokeRect(x,y,512,256)
    for(const dx of [56,456])for(const dy of [44,212]){
      ctx.beginPath();ctx.arc(x+dx,y+dy,4.2,0,Math.PI*2);ctx.fillStyle='#726f66';ctx.fill()
    }
  }
  const map=new T.CanvasTexture(stone)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  const finish=(color,roughness=.7,metalness=0,extra={})=>new T.MeshStandardMaterial({color,roughness,metalness,...extra})
  const cement=finish(0xb7ae9d,.87,0,{map,bumpMap:map,bumpScale:.012})
  const graphite=finish(0x282e31,.35,.28,{map,bumpMap:map,bumpScale:.006})
  const metal=finish(0x352d2a,.29,.78)
  const bronze=finish(0xda8b3c,.24,.89)
  const lamp=finish(0xffe6ba,.3,.1,{emissive:0xff963f,emissiveIntensity:5})
  const mesh=(geo,mat,x,y,z,parent=root)=>{
    const m=new T.Mesh(geo,mat)
    m.position.set(x,y,z)
    m.castShadow=m.receiveShadow=true
    parent.add(m)
    return m
  }
  function block(x,y,z,w,h,d,mat=cement){
    const geo=new T.BoxGeometry(w,h,d)
    const {uv,position,normal}=geo.attributes
    for(let i=0;i<uv.count;i++){
      const u=normal.getX(i)?position.getZ(i)+z:position.getX(i)+x
      const v=normal.getY(i)?position.getZ(i)+z:position.getY(i)+y
      uv.setXY(i,u/8,v/8)
    }
    return mesh(geo,mat,x,y,z)
  }

  // A circular aperture through a cast wall. The opening faces the ridge.
  const shape=new T.Shape()
  shape.moveTo(-14,-3);shape.lineTo(14,-3);shape.lineTo(14,11);shape.lineTo(-14,11);shape.closePath()
  const aperture=new T.Path()
  aperture.absarc(0,3.8,4.8,0,Math.PI*2,true)
  shape.holes.push(aperture)
  const wall=new T.ExtrudeGeometry(shape,{depth:.8,bevelEnabled:false,curveSegments:84})
  const uv=wall.attributes.uv
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)/8,uv.getY(i)/8)
  mesh(wall,cement,0,0,-7.2)
  mesh(new T.TorusGeometry(4.795,.042,8,180),bronze,0,3.8,-6.39)
  for(const s of [-1,1]){
    block(5.55*s,-.22,3,4,.65,20,graphite)
    block(3.62*s,.06,3,.18,.19,20,bronze)
    block(3.515*s,.014,3,.028,.05,20,lamp)
    block(7.7*s,4,3,.8,8,20)
    block(6.7*s,7.3,3,2.4,.62,20)
    for(let i=0;i<12;i++){
      const z=11.4-i*1.52
      block(5.66*s,3.5,z,.42,7,.54)
      block(5.43*s,3.5,z+.22,.04,7,.037,bronze)
      block(4.6*s,.108,z,1.9,.018,.025,metal)
      block(6.15*s,2.5,z-.18,.06,4.8,.06,lamp)
    }
  }
  for(let i=0;i<23;i++)block(0,7.24,11-i*.68,12.6,.47,.23,metal)
  for(let j=0;j<7;j++){
    const z=4.2+j*1.23
    block(0,.01,z,2.86,.24,1.13,graphite)
    block(0,.055,z+.57,2.7,.025,.02,bronze)
  }
  const pool=app.addWater({width:8,depth:21,position:[0,0,3],color:0x102e33,ripple:.0032})
  for(const [r,h,y,m] of [[1.72,.24,.07,graphite],[1.51,.045,.207,lamp],[1.53,.1,.272,metal],[1.22,.04,.34,bronze]]){
    mesh(new T.CylinderGeometry(r,r,h,112),m,0,y,0)
  }
  const art=new T.Group()
  art.position.y=2.53
  root.add(art)
  const rings=[]
  for(let i=0;i<4;i++){
    const g=new T.Group()
    art.add(g)
    const r=1.86-i*.235
    mesh(new T.TorusGeometry(r,.046,16,156),bronze,0,0,0,g)
    mesh(new T.TorusGeometry(r-.057,.012,8,156),lamp,0,0,0,g)
    const orb=mesh(new T.SphereGeometry(.096,24,16),i%2?lamp:bronze,0,r,0,g)
    orb.scale.y=.98
    rings.push(g)
  }
  const core=mesh(new T.IcosahedronGeometry(.78,2),finish(0x273b43,.19,.91,{flatShading:true}),0,0,0,art)
  const belt=mesh(new T.TorusGeometry(.79,.014,10,110),lamp,0,0,0,art)
  belt.rotation.x=1.28
  const shimmer=new T.PointLight(0xff994a,9,7)
  shimmer.position.set(0,1.8,1.2)
  root.add(shimmer)
  // Serrated ridgelines receding into haze.
  for(let i=0;i<6;i++){
    const geo=new T.PlaneGeometry(106,14,640,1)
    const a=geo.attributes.position
    for(let j=0;j<a.count;j++){
      const x=a.getX(j)
      const wave=Math.sin(x*.31+i*2.7)*1.25+Math.sin(x*.83+i)*.32+Math.sin(x*2.15+i)*.14
      const peak=1.05+i*1.15+wave+rand()*.19
      a.setY(j,a.getY(j)>0?peak:-7)
    }
    const m=mesh(geo,new T.MeshBasicMaterial({color:new T.Color(0x515e64).multiplyScalar(.48+i*.34)}),0,0,-13-i*4.8)
    m.castShadow=m.receiveShadow=false
  }

  // Branches are tapered segments. Several thousand leaves share one draw call.
  mesh(new T.CylinderGeometry(.61,.51,.51,48),graphite,4.4,.36,-1.7)
  mesh(new T.CylinderGeometry(.62,.62,.032,48),bronze,4.4,.62,-1.7)
  const tree=new T.Group()
  // Keep the silhouette clear of the mobile camera's view of the sculpture.
  tree.scale.x=.74
  tree.position.x=4.4*(1-tree.scale.x)
  root.add(tree)
  const bark=finish(0x3e3028)
  const leaves=[]
  function branch(o,dir,len,level){
    const end=o.clone().addScaledVector(dir,len)
    const axis=end.clone().sub(o)
    const segment=mesh(new T.CylinderGeometry(.026*level,.032*(level+1),len,7),bark,0,0,0,tree)
    segment.position.lerpVectors(o,end,.5)
    segment.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),axis.normalize())
    if(level>0)for(let i=0;i<3;i++){
      const n=dir.clone().add(new T.Vector3(rand()*1.8-.9,rand()*1.6-.81,rand()*1.9-.95))
      n.y=Math.max(n.y,-.35)
      branch(end,n.normalize(),len*(.55+rand()*.28),level-1)
    }else for(let j=0;j<57;j++)leaves.push(end.clone().add(new T.Vector3(rand()-.5,(rand()-.5)*.51,rand()-.5)))
  }
  branch(new T.Vector3(4.4,.07,-1.7),new T.Vector3(-.31,1,.04).normalize(),2.13,4)
  const instances=new T.InstancedMesh(new T.OctahedronGeometry(1),finish(0xffffff),leaves.length)
  const leaf=new T.Object3D()
  leaves.forEach((v,i)=>{
    leaf.position.copy(v)
    leaf.scale.set(.038+rand()*.055,.008,.072+rand()*.08)
    leaf.rotation.set(rand()*1.5-.7,rand()*6.28,rand()*2-1)
    leaf.updateMatrix()
    instances.setMatrixAt(i,leaf.matrix)
    instances.setColorAt(i,new T.Color().setHSL(.015+rand()*.075,.76,.19+rand()*.39))
  })
  instances.castShadow=instances.receiveShadow=true
  tree.add(instances)
  const limbs=tree.children.filter(m=>m.material===bark)
  tree.add(mergeStatic(limbs))
  for(const limb of limbs){tree.remove(limb);limb.geometry.dispose()}
  for(const mat of [cement,graphite,metal,bronze,lamp]){
    const parts=root.children.filter(node=>node.material===mat)
    if(parts.length<2)continue
    root.add(mergeStatic(parts))
    for(const part of parts){root.remove(part);part.geometry.dispose()}
  }
  const off=app.onFrame((_,t)=>{
    core.rotation.set(.2,t*.25,.26)
    rings.forEach((ring,i)=>ring.rotation.set(.26*Math.sin(t*.25+i)+i*.25,t*(i%2?-.23:.14)+i*.78,t*.18+i))
  })
  return ()=>{off();pool.dispose();disposeObject(root)}
}
