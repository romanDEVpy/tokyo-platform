import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

const source=readFileSync('dist/koenji.js')
assert.ok(source.includes('Copyright (c) 2026 norio'))
const host=createServer((req,res)=>{
  if(req.url==='/koenji.js'){
    res.writeHead(200,{'content-type':'text/javascript'})
    res.end(source)
  }else if(req.url==='/'){
    res.writeHead(200,{'content-type':'text/html'})
    res.end('<!doctype html><link rel="icon" href="data:,"><main style="width:320px;height:200px"></main>')
  }else{res.writeHead(404);res.end()}
})
await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve))
const browser=await chromium.launch({
  executablePath:process.env.CHROME || undefined, channel:process.env.CHROME?undefined:'chrome',
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader',
    '--enable-features=Vulkan','--use-vulkan=swiftshader','--disable-vulkan-surface','--ignore-gpu-blocklist']
})
try{
  for(const backend of ['webgpu','webgl2']){
    const page=await browser.newPage({viewport:{width:360,height:240},hasTouch:backend==='webgl2'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{
      if(m.type()==='error'||/validation error|invalid shader|compilation failed|^\[Invalid/i.test(m.text()))errors.push(m.text())
    })
    await page.goto('http://127.0.0.1:'+host.address().port)
    const details=await page.evaluate(async backend=>{
      const {createEngine,THREE:T,mergeStatic,applyStudioProfile}=await import('/koenji.js')
      const host=document.querySelector('main')
      const app=await createEngine(host,{position:[0,1.8,5],target:[0,1,0],autoStart:false,backend,orbit:true})
      window.app=app
      const box=new T.Mesh(new T.BoxGeometry(1.7,1.7,1.7),new T.MeshStandardMaterial({color:0xfb5521}))
      box.position.y=1
      box.castShadow=box.receiveShadow=true
      const clone=box.clone()
      clone.position.x=2
      const combined=mergeStatic([box,clone])
      combined.geometry.computeBoundingBox()
      if(combined.geometry.boundingBox.max.x<2.8)throw Error('Incorrect merge transform')
      combined.geometry.dispose()
      app.scene.add(box)
      const water=app.addWater({width:8,depth:8})
      app.setLighting({elevation:22,azimuth:140,fill:1.1,fogDensity:.004,power:4,softness:1})
      if(app.scene.fog.density!==.004||app.sun.intensity!==4)throw Error('Light rig')
      const previous=app.scene.environment
      app.captureEnvironment([0,1.2,0],{size:128,exclude:[box]})
      if(previous===app.scene.environment||!box.visible||!water.mesh.visible)throw Error('Probe')
      app.clearCapture()
      if(previous!==app.scene.environment)throw Error('Probe restore')
      app.render()
      water.dispose()
      const mirror=app.addReflector({width:8,depth:8,kind:'wet',roughness:.08,strength:.8})
      const panel=app.addReflector({width:4,depth:4,position:[0,1,-2],rotation:[0,0,0]})
      app.render()
      panel.dispose()
      mirror.strength=0
      if(mirror.mesh.visible)throw Error('Disabled reflector')
      mirror.strength=.95
      Object.assign(app.look,{contrast:1.06,aberration:.00035,distortion:1,warmth:.22})
      const profile={mode:'station',version:1,settings:{...app.look,power:1,fill:1,
        reflections:1,roughness:.7,softness:1.6,fogDensity:.005,wet:.76,blur:.2,fov:49}}
      for(let i=0;i<2;i++)applyStudioProfile(app,profile,{root:box,floor:mirror})
      if(box.material.roughness!==.7||mirror.strength!==.76||app.camera.fov!==49)throw Error('Studio profile')
      let invalid=false
      try{applyStudioProfile(app,{...profile,settings:{...profile.settings,power:-10}})}catch{invalid=true}
      if(!invalid||app.sun.intensity!==5.1)throw Error('Profile validation')
      let calls=0
      const off=app.onFrame(()=>calls++)
      app.render()
      app.render(.016)
      off()
      const rect=app.canvas.getBoundingClientRect()
      const hit=app.pick(rect.left+160,rect.top+100)
      return [app.backend,app.quality,app.canvas.width,app.canvas.height,calls,hit?.object===box]
    },backend)
    console.log(backend,details)
    assert.deepEqual(details,[backend,backend==='webgpu'?'cinema':'lite',320,200,2,true])
    await page.waitForTimeout(300)
    const shot=await page.locator('canvas').screenshot()
    assert.ok(shot.length>2000,'Unexpectedly blank canvas')
    if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/'+backend+'.png'})
    const result=await page.evaluate(async()=>{
      const app=window.app
      const host=app.canvas.parentNode
      const buf=new Float32Array([-1,0,0,1,0,0,0,2,0])
      const data={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
        meshes:[{primitives:[{attributes:{POSITION:0}}]}],
        accessors:[{componentType:5126,count:3,type:'VEC3',bufferView:0,min:[-1,0,0],max:[1,2,0]}],
        bufferViews:[{buffer:0,byteLength:36}],buffers:[{byteLength:36}]}
      const json=new TextEncoder().encode(JSON.stringify(data))
      const size=Math.ceil(json.length/4)*4
      const glb=new Uint8Array(28+size+36)
      glb.fill(32)
      new Uint32Array(glb.buffer,0,5).set([0x46546c67,2,glb.length,size,0x4e4f534a])
      glb.set(json,20)
      new Uint32Array(glb.buffer,20+size,2).set([36,0x004e4942])
      glb.set(new Uint8Array(buf.buffer),28+size)
      const url=URL.createObjectURL(new Blob([glb]))
      const model=await app.loadModel(url)
      window.modelURL=url
      host.style.width='250px'
      app.resize()
      app.setPreset('blueHour')
      app.render(.016)
      const values=[app.canvas.width,model.root.parent===app.scene,app.camera.aspect]
      model.dispose()
      app.pause()
      await app.dispose()
      await app.dispose()
      values.push(host.children.length,model.root.parent===null)
      return values
    })
    assert.deepEqual(result,[250,true,1.25,0,true])
    if(backend==='webgpu'){
      const embedded=await page.evaluate(async()=>{
        const {defineViewer}=await import('/koenji.js')
        defineViewer()
        defineViewer()
        const viewer=document.createElement('koenji-viewer')
        viewer.style.height='165px'
        viewer.setAttribute('transparent','')
        viewer.setAttribute('src',window.modelURL)
        const loaded=new Promise((resolve,reject)=>{
          viewer.addEventListener('koenji-ready',e=>resolve(e.detail.app),{once:true})
          viewer.addEventListener('koenji-error',e=>reject(e.detail),{once:true})
        })
        document.querySelector('main').append(viewer)
        const instance=await loaded
        const quality=instance.quality
        const before=viewer.shadowRoot.querySelectorAll('canvas').length
        viewer.remove()
        return [quality,before,viewer.shadowRoot.querySelectorAll('canvas').length]
      })
      assert.deepEqual(embedded,['lite',1,0])
      console.log('PASS custom element, transparent model and unmount')
    }
    await page.waitForTimeout(200)
    assert.deepEqual(errors.map(x=>x.slice(0,600)).slice(0,6),[])
    await page.close()
    console.log('PASS',backend,'render, water, hit test, GLB, resize, preset, disposal')
  }
}finally{await browser.close();host.close()}
