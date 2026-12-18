import { createEngine } from '../engine/src/index'
import { platform } from './station'
import { modelStudio } from './model'

const $=s=>document.querySelector(s)
const query=new URLSearchParams(location.search)
const standalone=query.has('model')
function switchMode(model){
  const url=new URL(location.href)
  if(model)url.searchParams.set('model','1')
  else url.searchParams.delete('model')
  location.assign(url)
}
$('#escape').onclick=()=>switchMode(true)
$('#escape').hidden=standalone
function progress(message,n){
  $('#status').textContent=message
  $('progress').value=n
}
function fail(error){
  console.error(error)
  $('#load').hidden=false
  $('#status').textContent='Не удалось запустить сцену. '+error.message
  $('progress').hidden=true
}
let timer
function notify(msg){
  clearTimeout(timer)
  $('#toast').textContent=msg
  $('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,4200)
}
async function boot(){
  const app=await createEngine($('main'),{fov:standalone?44:49,reversedDepthBuffer:!standalone&&!!navigator.gpu,
    orbit:standalone||!navigator.gpu,autoStart:false,onError:fail})
  if(app.backend!=='webgpu'&&!standalone&&!app.controls){
    await app.dispose()
    switchMode(true)
    return
  }
  const station=!standalone&&app.backend==='webgpu'
  if(!station)$('#preset').options[0].text='Закат'
  const mode=station?'station':'model'
  const compact=app.quality==='lite'
  if(!station)app.camera.fov=44
  const world=station?await platform(app,progress):modelStudio(app)
  const defaults={...app.look,flare:1,saturation:.868,grain:.019,vignette:.204,distortion:1,aberration:.00037,
    power:1,fill:1,reflections:1,roughness:1,softness:1.58,fogDensity:.0076,wet:0,blur:.23,fov:app.camera.fov,
    ...(!station?{power:5.1,fill:1.04,reflections:.73,azimuth:145.5,elevation:14.15}:{})}
  const presets=[defaults,
    {...defaults,wet:.82,blur:.19,roughness:.79,reflections:1.32,contrast:1.07,warmth:-.19,fogDensity:.0096,bloom:.14},
    {...defaults,power:defaults.power*.24,fill:.6,wet:.52,reflections:1.18,exposure:.68,flare:.15,shafts:.16,
      saturation:.7,warmth:-.97,contrast:1.06,grain:.024,bloom:.17}]
  const controls=[
    'Освещение',['power','Солнце',0,station?3:12,.01],['fill','Рассеянный свет',0,3,.01],
    ...(!station?[['azimuth','Азимут, °',-180,180,.1],['elevation','Высота, °',1,89,.05]]:[]),
    ['softness','Мягкость теней',0,6,.01],['fogDensity','Дымка',0,.045,.0001],
    'Поверхности',['reflections','Отражения окружения',0,3,.01],['roughness','Шероховатость ×',.1,2,.01],
    ['wet','Влажность пола',0,1,.01],['blur','Размытие отражения',0,1,.01],
    'Камера',['fov','Угол обзора, °',28,92,1],['exposure','Экспозиция',.15,3,.01],
    ...(!compact?[['bloom','Свечение',0,.45,.005],['shafts','Лучи света',0,2,.01],
      ['flare','Блик объектива',0,2,.01],['ao','Контактные тени',0,1,.01],
      'Цвет и оптика',['contrast','Контраст',.6,1.4,.01],['warmth','Теплота',-1,1,.01],
      ['saturation','Насыщенность',0,2,.001],['grain','Зерно',0,.06,.001],['vignette','Виньетка',0,.42,.001],
      ['distortion','Дисторсия',0,1,.01],['aberration','Хроматизм',0,.0015,.00001]]:[])
  ]
  const fields=new Map()
  const state={...defaults}
  function apply(){
    for(const key in app.look)app.look[key]=state[key]
    app.camera.fov=state.fov
    app.camera.updateProjectionMatrix()
    world.apply(state)
    app.resetHistory()
  }
  function choose(values,index){
    const next={...defaults}
    for(const [key,{min,max}] of fields){
      const value=values[key]
      if(!Number.isFinite(value)||value<min||value>max)throw Error('Проверь значение '+key)
      next[key]=value
    }
    Object.assign(state,next)
    for(const [key,{input,output}] of fields){
      input.value=state[key]
      output.value=state[key]
    }
    $('#preset').selectedIndex=index
    apply()
  }
  for(const item of controls){
    if(typeof item==='string'){
      const title=document.createElement('h2')
      title.textContent=item
      $('#sliders').append(title)
      continue
    }
    const [key,name,min,max,step]=item
    const label=document.createElement('label')
    label.innerHTML='<span class="line"><span>'+name+'</span><output></output></span><input type="range">'
    const input=label.querySelector('input'),output=label.querySelector('output')
    Object.assign(input,{id:key,min,max,step})
    fields.set(key,{input,output,min,max})
    input.oninput=()=>{
      state[key]=input.valueAsNumber
      output.value=input.value
      $('#preset').selectedIndex=3
      apply()
    }
    $('#sliders').append(label)
  }
  $('#preset').onchange=e=>choose(presets[e.target.selectedIndex],e.target.selectedIndex)
  $('#reset').onclick=()=>choose(defaults,0)
  $('#save').onclick=()=>{
    const blob=new Blob([JSON.stringify({version:1,mode,settings:state},null,2)],{type:'application/json'})
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob)
    a.download='koenji-'+mode+'.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  $('#read').onclick=()=>$('#json').click()
  $('#json').onchange=async e=>{
    const f=e.target.files[0]
    if(!f)return
    try{
      const data=JSON.parse(await f.text())
      if(data.mode!==mode||data.version!==1)throw Error('Выбери настройки для текущего режима')
      choose(data.settings,3)
      notify('Настройки загружены')
    }catch(error){notify(error.message)}
    e.target.value=''
  }
  const panel=open=>{
    $('#panel').hidden=!open
    $('#hud').hidden=open
  }
  $('#tune').onclick=()=>panel(true)
  $('#close').onclick=()=>panel(false)
  document.addEventListener('keydown',e=>{if(e.key==='Escape')panel(false)})
  $('#full').hidden=!document.fullscreenEnabled
  $('#full').onclick=async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()}
    catch{notify('Полный экран недоступен')}
  }
  let angle=0
  $('#view').onclick=()=>{angle=(angle+1)%4;world.view(angle)}
  $('#controls').hidden=!station
  $('#source').textContent=station?'Коэндзи · 2026   /   Платформа':'Студия GLB · Перетаскивай для вращения'
  if(station){
    for(const [button,direction] of [[$('#forward'),1],[$('#back'),-1]]){
      button.onpointerdown=e=>{button.setPointerCapture(e.pointerId);world.move(direction)}
      button.onlostpointercapture=()=>world.move(0)
    }
    $('#open').textContent='Студия GLB'
    $('#open').onclick=()=>switchMode(true)
  }else{
    if(compact)$('#source').textContent='WebGL 2 · Для станции нужен WebGPU'
    else{
      const back=document.createElement('button')
      back.textContent='← На станцию'
      back.onclick=()=>switchMode(false)
      $('#source').after(back)
    }
    $('#open').textContent='Открыть GLB'
    $('#open').onclick=()=>$('#model').click()
    $('#model').onchange=async e=>{
      const file=e.target.files[0]
      if(!file)return
      $('#open').disabled=true
      try{
        await world.load(file)
        angle=0
        $('#source').textContent=file.name
        panel(false)
        app.resize()
        world.refit()
      }catch(error){notify(error.message)}
      finally{e.target.value='';$('#open').disabled=false}
    }
  }
  let frames=0,last=performance.now()
  app.onFrame(()=>{
    frames++
    const now=performance.now()
    if(now-last>900){
      $('#stats').textContent=app.backend.toUpperCase()+' · '+app.canvas.width+'×'+app.canvas.height+
        ' · '+Math.round(frames*1000/(now-last))+' FPS'
      frames=0;last=now
    }
  })
  choose(defaults,0)
  app.render()
  app.start()
  $('#load').hidden=true
  panel(!station)
  document.body.dataset.ready='1'
}
boot().catch(fail)
