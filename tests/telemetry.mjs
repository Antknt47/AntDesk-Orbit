import assert from 'node:assert/strict';

export async function verifyTelemetry(browser,url) {
  const page = await browser.newPage({locale:'ja-JP',viewport:{width:1280,height:720}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let state = 'ok', polls = 0;
  await page.route('http://127.0.0.1:48127/v1/snapshot',route=>{
    polls++;
    if (state==='lost') return route.abort();
    const timestamp = Date.now()-(state==='stale'?6000:0);
    const values = {cpu:0,gpu:42.5,ram:12.5,ramTotal:32,vram:6,vramTotal:8,ssdTemp:49,up:0,down:1.3,cpuPower:null,cpuTemp:'80'};
    if (state==='package') delete values.vramTotal;
    if (state==='package') Object.assign(values,{cpuTemp:44,cpuPower:31.64});
    return route.fulfill({json:{timestamp,values},headers:{'Access-Control-Allow-Origin':'*'}});
  });
  try {
    await page.goto(url+'?live&sky=static');
    const gpu = page.locator('.gpu strong');
    const offline = page.locator('footer.orbit-only');
    const simulated = page.locator('aside');
    const connect = () => page.waitForFunction(()=>document.querySelector('.gpu strong')?.textContent==='42.5');
    await connect();
    assert.equal(await page.locator('.cpu strong').textContent(),'0.0');
    assert.equal(await page.locator('[data-metric="cpuTemp"],[data-metric="cpuPower"]').count(),0);
    assert.equal(await simulated.count(),0);
    const bars=await page.locator('.memory meter').evaluateAll(nodes=>nodes.map(m=>{
      const r=m.getBoundingClientRect(),label=m.parentElement.querySelector('span').getBoundingClientRect();
      return [m.getAttribute('aria-label'),m.value/m.max,r.height>=2 && r.bottom<=label.top && r.width>0];
    }));
    assert.deepEqual(bars,[['RAM',12.5/32,true],['VRAM',6/8,true]]);
    const start=polls;
    const points=await page.evaluate(async()=>{
      const gauges=[...document.querySelectorAll('.gauge')];
      const positions=gauges.map(()=>({x:[],scroll:[]}));
      for (let i=0;i<15;i++) {
        await new Promise(resolve=>setTimeout(resolve,150));
        gauges.forEach((g,j)=>{
          positions[j].x.push(g.querySelector('circle').getBoundingClientRect().x);
          positions[j].scroll.push(g.querySelector('path.trend').getCTM().e);
        });
      }
      return positions;
    });
    assert.equal(points.length,2);
    for (const {x,scroll} of points) {
      assert.ok(Math.max(...x)-Math.min(...x)<.01,'History head drifted horizontally');
      assert.ok(Math.max(...scroll)-Math.min(...scroll)>.1,'History stopped scrolling');
    }
    assert.ok(polls-start>=4 && polls-start<=5,'Expected 2 Hz polling');
    assert.ok(await page.locator('.cpu .trend').evaluate(el=>el.getAttribute('d').split('L').length)>=4);
    state='package';
    const temp=page.locator('[data-metric="cpuTemp"]');
    const power=page.locator('[data-metric="cpuPower"]');
    await power.waitFor({timeout:4000});
    assert.equal(await page.locator('.gpu meter').count(),0);
    assert.equal(await page.locator('[data-metric=vram] b').textContent(),'6.0');
    assert.equal(await temp.locator('b').textContent(),'44.0');
    assert.equal(await temp.locator('small').textContent(),'°C');
    assert.equal(await power.locator('b').textContent(),'32');
    assert.equal(await power.locator('small').textContent(),'W');
    state='ok';
    await power.waitFor({state:'detached',timeout:4000});
    assert.equal(await temp.count(),0);
    assert.equal(await gpu.textContent(),'42.5');
    await page.evaluate(()=>window.wallpaperPropertyListener.setPaused(true));
    const paused=polls;
    await page.waitForTimeout(1200);
    assert.equal(polls,paused);
    state='stale';
    await page.evaluate(()=>window.wallpaperPropertyListener.setPaused(false));
    await offline.waitFor({timeout:4000});
    assert.equal(await page.locator('.processors, .system .details, aside').count(),0);
    assert.ok(await page.locator('time').isVisible());
    assert.ok(await page.locator('.globe').isVisible());
    state='ok';
    await connect();
    state='lost';
    await offline.waitFor({timeout:8500});
    assert.equal(await simulated.count(),0);
    const mode = value => page.evaluate(value=>window.wallpaperPropertyListener.applyUserProperties({
      orbittelemetry:{value}
    }),value);
    await mode('demo');
    await simulated.waitFor({timeout:2500});
    assert.equal(await simulated.textContent(),'シミュレーション');
    for (const [language,label] of [['zh-chs','模拟数据'],['ja-jp','シミュレーション'],['es-es','SIMULATED'],['en-us','SIMULATED']]) {
      await page.evaluate(language=>window.wallpaperPropertyListener.applyGeneralProperties({language}),language);
      await page.getByText(label,{exact:true}).waitFor({timeout:3000});
    }
    const selectLanguage = value => page.evaluate(value=>window.wallpaperPropertyListener.applyUserProperties({
      orbitlanguage:{value}
    }),value);
    for (const [choice,lang,button,down,power,date] of [
      ['zh','zh-Hans','轨道观光','下行','功耗',/年.*月.*日.*星期/],
      ['ja','ja','軌道ツアー','受信','消費電力',/年.*月.*日.*曜日/],
      ['en','en','Sightseeing','DOWN','POWER',/^[A-Za-z]+,/],
      ['auto','zh-Hans','轨道观光','下行','功耗',/年.*月.*日.*星期/]
    ]) {
      await selectLanguage(choice);
      if (choice!=='auto') await page.evaluate(()=>window.wallpaperPropertyListener.applyGeneralProperties({language:'zh-chs'}));
      await page.getByRole('button',{name:button}).waitFor({timeout:2500});
      assert.equal(await page.locator('html').getAttribute('lang'),lang);
      assert.equal(await page.locator('[data-metric="down"] span').textContent(),down);
      assert.equal(await page.locator('[data-metric="gpuPower"] span').textContent(),power);
      assert.match(await page.getByTestId('date').textContent(),date);
      assert.ok(await page.locator('.details [data-metric] span').evaluateAll(nodes=>nodes.every(node=>
        node.getBoundingClientRect().width<=node.parentElement.getBoundingClientRect().width+1)));
    }
    await mode('live');
    await offline.waitFor({timeout:2500});
    assert.equal(await page.locator('.processors, .system .details, aside').count(),0);
    assert.ok(await page.locator('time').isVisible());
    assert.ok(await page.locator('.globe').isVisible());
    state='ok';
    await connect();
    assert.equal(await offline.count(),0);
    assert.deepEqual(errors,[]);
    console.log('Local telemetry, pause, stale data, disconnect, demo switch and recovery: OK');
  } finally { await page.close(); }
}
