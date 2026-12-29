// tests/live_kernel.py supplies the in-flight display from its disposable kernel.
import {chromium,firefox,webkit} from 'playwright-core'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const sample=readFileSync(0,'utf8')
assert(sample.startsWith('<iframe title="ORBITA live" sandbox=""'))
assert(!sample.includes('<script') && sample.length<30000)
for(const engine of [chromium,firefox,webkit]){
  const browser=await engine.launch(engine===chromium?{channel:'chromium'}:{})
  try{
    for(const motion of ['no-preference','reduce']){
      const page=await browser.newPage({reducedMotion:motion,offline:true})
      let requests=0
      page.on('request',()=>{requests++})
      await page.route('**/*',route=>route.abort())
      await page.goto('data:text/html;charset=utf-8,'+encodeURIComponent(sample))
      const frame=page.frameLocator('iframe')
      const pulse=frame.locator('.pulse').first()
      const warning=frame.locator('aside')
      await pulse.waitFor({timeout:5000})
      assert(await warning.isHidden())
      assert.equal(await pulse.evaluate(el=>getComputedStyle(el).animationName),
                   motion==='reduce'?'none':'breathe')
      await warning.waitFor({state:'visible',timeout:5000})
      assert.match(await warning.innerText(),/Completion unconfirmed/)
      const playing=await frame.locator('body').evaluate(el=>
        el.getAnimations({subtree:true}).some(a=>a.playState==='running'))
      assert(!playing)
      assert.equal(requests,0)
      await page.close()
    }
    console.log(engine.name(),browser.version(),'preview expired with both motion preferences')
  }finally{await browser.close()}
}
