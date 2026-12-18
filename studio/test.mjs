import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'

const browser=await chromium.launch({
  executablePath:process.env.CHROME || undefined, channel:process.env.CHROME?undefined:'chrome',
  args:['--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader',
    '--enable-features=Vulkan','--use-vulkan=swiftshader','--disable-vulkan-surface','--ignore-gpu-blocklist']
})
try{
  for(const mode of ['station','model','fallback']){
    const station=mode==='station'
    const viewport=station?{width:800,height:360}:{width:390,height:720}
    const page=await browser.newPage({viewport,hasTouch:true,isMobile:true,locale:'ru-RU',offline:true})
    page.setDefaultTimeout(150000)
    if(mode==='fallback')await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}))
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url())})
    page.on('console',m=>{
      if(m.type()==='error'||/validation error|invalid shader|compilation failed|^\[Invalid/i.test(m.text()))errors.push(m.text())
    })
    const url=new URL('../engine/release/Koenji-Studio.html',import.meta.url)
    if(mode==='model')url.searchParams.set('model','1')
    await page.goto(url.href,{waitUntil:'commit'})
    await page.waitForSelector('body[data-ready]',{state:'attached',timeout:300000})
    assert.equal(await page.isVisible('#controls'),station)
    if(!station)await page.click('#close')
    if(station)await page.waitForTimeout(3200)
    const dry=await page.screenshot()
    await page.selectOption('#preset',{index:1})
    await page.waitForTimeout(station?4200:350)
    const wet=await page.screenshot()
    assert.ok(!dry.equals(wet)&&dry.length>10000&&wet.length>10000)
    if(process.env.SHOTS){
      const { writeFileSync }=await import('node:fs')
      writeFileSync(process.env.SHOTS+'/'+mode+'-dry.png',dry)
      writeFileSync(process.env.SHOTS+'/'+mode+'-wet.png',wet)
    }
    await page.click('#tune')
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#save')])
    const path=await download.path()
    const saved=JSON.parse(readFileSync(path))
    assert.equal(saved.settings.wet,.82)
    assert.equal(saved.mode,station?'station':'model')
    await page.click('#reset')
    assert.equal(await page.inputValue('#wet'),'0')
    await page.setInputFiles('#json',path)
    await page.waitForFunction(()=>document.querySelector('#wet').value==='0.82')
    await page.click('#close')
    await page.click('#view')
    assert.deepEqual(errors.map(x=>x.slice(0,300)).slice(0,6),[])
    console.log('PASS offline, presets, JSON roundtrip, viewpoint',mode)
    await page.close()
  }
}finally{await browser.close()}
