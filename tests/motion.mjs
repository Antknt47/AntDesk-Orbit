import assert from 'node:assert/strict';

export async function verifyMotion(browser,url) {
  const page=await browser.newPage({viewport:{width:1920,height:1080},reducedMotion:'no-preference'});
  try {
    await page.addInitScript(()=>{
      let now=Date.UTC(2026,4,1,10,20,58);
      Date.now=()=>now;
      let publish;
      window.send=(cpu,step=1000)=>{
        now+=step;
        const value=(value,unit)=>({value,unit,status:'available',timestamp:now});
        publish({cpu:value(cpu,'%'),gpu:value(100-cpu,'%'),up:value(0,'MB/s'),down:value(20,'MB/s')});
        document.dispatchEvent(new Event('visibilitychange'));
      };
      window.orbitSources={telemetry:{
        subscribe(fn){publish=fn;return ()=>{};},
        async start(){window.send(76,0);},async stop(){}
      }};
    });
    await page.goto(url+'?sky=static');
    await page.waitForFunction(()=>document.querySelector('.cpu strong')?.textContent==='76.0');
    await page.waitForSelector('canvas[data-renderer="webgl2"]',{timeout:10000});
    await page.evaluate(()=>{
      window.mismatches=[];
      const check=()=>{
        for (const gauge of document.querySelectorAll('.gauge')) {
          const arc=parseFloat(gauge.querySelector('.active').getAttribute('stroke-dasharray'));
          const number=Number(gauge.querySelector('strong').textContent);
          if (arc!==number) window.mismatches.push({arc,number});
        }
      };
      check();
      for (const gauge of document.querySelectorAll('.gauge')) {
        new MutationObserver(check).observe(gauge,{subtree:true,characterData:true,childList:true,attributes:true,attributeFilter:['stroke-dasharray']});
      }
    });
    const sample=()=>page.evaluate(()=>{
      const get=s=>document.querySelector(s);
      return {
        length:parseFloat(get('.cpu .active').getAttribute('stroke-dasharray')),
        trace:get('.cpu .trend').getAttribute('d'),
        up:get('[data-metric=up] .beam').style.opacity,
        down:get('[data-metric=down] .beam').getAttribute('stroke-dashoffset'),
        rolling:document.querySelectorAll('[data-from]').length,
        main:get('.cpu strong').textContent
      };
    });
    const transition=async (target,expected,step=500)=>{
      await page.evaluate(({target,step})=>{
        const node=document.querySelector('.cpu strong');
        window.steps=[Number(node.textContent)];
        window.observer=new MutationObserver(()=>window.steps.push(Number(node.textContent)));
        window.observer.observe(node,{subtree:true,characterData:true,childList:true});
        window.send(target,step);
      },{target,step});
      await page.waitForFunction(t=>Number(document.querySelector('.cpu strong').textContent)===t,expected,{timeout:3000});
      return page.evaluate(()=>{window.observer.disconnect();return window.steps;});
    };
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const falling=await transition(12,44);
    console.log('76 to 44:',falling);
    assert.ok(falling.length>2 && falling.every((v,i)=>!i || v<=falling[i-1]));
    await page.waitForFunction(()=>document.querySelector('.cpu strong').textContent==='44.0');
    const active=await sample();
    assert.equal(active.length,44);
    assert.equal(active.rolling,0);
    await page.waitForTimeout(550);
    const end=await sample();
    assert.equal(end.length,44);
    assert.ok(end.trace.endsWith('L151.00 178.12'));
    assert.equal(end.up,'0');
    assert.notEqual(end.down,active.down);
    assert.equal(end.rolling,0);
    assert.equal(end.trace.split('L').length,2);
    await transition(10,10,6000);
    const rising=await transition(30,20);
    assert.ok(rising.length>2 && rising.every((v,i)=>!i || v>=rising[i-1]));
    console.log('10 to 20:',rising);
    const send=async cpu=>{
      await page.evaluate(v=>window.send(v,500),cpu);
      await page.waitForTimeout(500);
      return Number((await sample()).main);
    };
    const a=await send(32);
    const b=await send(44);
    assert.ok(a>20 && a<=24 && b>a && b<=29);
    await page.waitForFunction(()=>document.querySelector('.cpu strong').textContent==='29.0',null,{timeout:2000});
    assert.equal((await sample()).trace.split('L').length,4);
    await transition(44,32);
    await transition(44,38.8);
    await transition(44,41.6);
    await transition(44,44);
    assert.equal(await page.locator('.track + path.active').count(),2);
    await page.evaluate(()=>window.send(90,500));
    await page.waitForTimeout(300);
    const spike=await sample();
    assert.ok(spike.trace.endsWith('L151.00 159.40'));
    assert.ok(spike.length<=53.2);
    assert.equal(await page.locator('.gauge .peak').count(),0);
    await page.evaluate(()=>window.wallpaperPropertyListener.setPaused(true));
    const stopped=await sample();
    await page.waitForTimeout(250);
    assert.deepEqual(await sample(),stopped);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{window.wallpaperPropertyListener.setPaused(false);window.send(32,6000);});
    await page.waitForFunction(()=>document.querySelector('.cpu strong').textContent==='32.0');
    const reset=await sample();
    assert.equal(reset.length,32);
    assert.equal(reset.rolling,0);
    assert.equal(reset.trace.split('L').length,1);
    assert.deepEqual(await page.evaluate(()=>window.mismatches),[]);
    console.log('HUD motion, history, digits, arrows, pause and reduced motion: OK');
  } finally { await page.close(); }
}
