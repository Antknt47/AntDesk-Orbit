import { verifyMotion } from './motion.mjs';
import { verifyGlobe } from './globe.mjs';
import { verifyTelemetry } from './telemetry.mjs';
import { verifyCloudShadows } from './clouds.mjs';
import { verifySky } from './sky.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const url = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge' });
  await verifyTelemetry(browser,url);
  await verifyGlobe(browser,url);
  await verifyMotion(browser,url);
  await verifyCloudShadows(browser);
  await verifySky(browser, url);
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.paints = 0;
    const proto = WebGL2RenderingContext.prototype;
    const gradient = proto.drawArrays;
    proto.drawArrays = function (...args) {
      window.paints++;
      return gradient.apply(this, args);
    };
  });
  await page.goto(url + '?sky=static');
  await page.waitForSelector('canvas[data-renderer="webgl2"]', {timeout: 8000});
  await page.getByText('SIMULATED').waitFor({ timeout: 5000 });
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    const faces = await Promise.all([500,600].map(weight =>
      document.fonts.load(weight + ' 32px "Orbit Rajdhani"', '0123456789CPU%°C')));
    const digits = [...document.querySelectorAll('time .digit')];
    return {
      embedded: faces.every(group => group.length === 1 && group[0].status === 'loaded'),
      stable: digits.length === 6 && new Set(digits.map(d => d.offsetWidth)).size === 1,
      external: performance.getEntriesByType('resource').some(r => r.initiatorType === 'css' && /^https?:/.test(r.name))
    };
  });
  assert.deepEqual(fonts, { embedded: true, stable: true, external: false });
  const start = await page.evaluate(() => window.paints);
  assert.ok(start >= 2);
  const before = await page.locator('time').innerText();
  await page.waitForTimeout(3100);
  assert.notEqual(await page.locator('time').innerText(), before);
  assert.equal(await page.evaluate(() => window.paints), start);
  console.log('1920x1080, 3.1s: no static sky repaints');
  const offsets = await page.evaluate(() => {
    const listener = window.wallpaperPropertyListener;
    const apply = value => listener.applyUserProperties({orbittaskbar:{value}});
    const bottom = () => document.querySelector('.memory').getBoundingClientRect().bottom;
    const work = (available,top) => {
      Object.defineProperty(screen,'availHeight',{value:available,configurable:true});
      Object.defineProperty(screen,'availTop',{value:top,configurable:true});
      screen.dispatchEvent(new Event('change'));
    };
    Object.defineProperty(window,'screenY',{value:-1080,configurable:true});
    apply('off');
    const base = bottom(), results = [];
    const sample = () => results.push(Math.round(base-bottom()));
    work(1040,-1080); apply('auto'); sample();
    work(1040,-1040); sample();
    work(1080,-1080); sample();
    apply('manual'); sample();
    listener.applyUserProperties({orbitinset:{value:240}}); sample();
    apply('off'); sample();
    return results;
  });
  assert.deepEqual(offsets,[40,0,0,48,160,0]);
  assert.equal(await page.evaluate(() => window.paints),start);
  for (const [width, height] of [[1280,720],[1440,900],[1920,1080],[2560,1440],[3440,1440],[5120,1440],[3840,2160]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(w => document.querySelector('canvas').width === w, width);
    await page.evaluate(() => window.wallpaperPropertyListener.applyUserProperties({
      orbittaskbar:{value:'manual'},orbitinset:{value:64}
    }));
    const ok = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-metric]')];
      const boxes = [...nodes, document.querySelector('header'),document.querySelector('.navigator')].map(el => el.getBoundingClientRect());
      const globe = document.querySelector('.globe canvas').getBoundingClientRect();
      const balanced = Math.abs((innerWidth-globe.right)-(innerHeight-64-globe.bottom)) < 1;
      return balanced && nodes.length === 11 && new Set(nodes.map(el => el.dataset.metric)).size === 11 &&
        document.querySelectorAll('.gauge .track').length === 2 &&
        document.querySelectorAll('.system .transfer').length === 2 &&
        document.querySelector('.gpu').getBoundingClientRect().right < innerWidth/2 &&
        boxes.every((a,i) => a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight-64 &&
          boxes.every((b,j) => i === j || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
    });
    assert.ok(ok, width + 'x' + height);
  }
  await page.setViewportSize({width:1280,height:720});
  await page.addInitScript(() => {
    if(location.search.includes('navigation')) Date.now = () => Date.UTC(2026,3,28,1,3,30);
  });
  await page.goto(url+'?sky=static&navigation');
  await page.waitForSelector('canvas[data-renderer="webgl2"]');
  await page.evaluate(() => window.wallpaperPropertyListener.applyUserProperties({
    orbittaskbar:{value:'manual'},orbitinset:{value:40}
  }));
  await page.locator('output').filter({hasText:'°'}).waitFor();
  const globe = await page.locator('.globe').boundingBox();
  const info = await page.locator('.navigation-info').boundingBox();
  assert.ok(info.x+info.width <= globe.x);
  const lockBox=await page.getByRole('button',{name:'Lock orbit'}).boundingBox();
  const resetBox=await page.getByRole('button',{name:'Reset orbit'}).boundingBox();
  assert.ok(lockBox.x>globe.x+globe.width*.8 && resetBox.x===lockBox.x);
  assert.ok(Math.abs(resetBox.y-globe.y)<1 && Math.abs(lockBox.y+lockBox.height-globe.y-globe.height)<1);
  const pose = () => page.evaluate(() => {
    const gl = document.querySelector('main > canvas').getContext('webgl2');
    const p = gl.getParameter(gl.CURRENT_PROGRAM);
    const get = name => [...gl.getUniform(p,gl.getUniformLocation(p,name))];
    const {e,f}=document.querySelector('.camera-marker').getScreenCTM();
    return {eye:get('eye'),side:get('right'),label:document.querySelector('output').textContent,
      marker:[Math.round(e),Math.round(f)]};
  });
  const drag = async (dx,dy,prev) => {
    const x = globe.x+globe.width/2, y = globe.y+globe.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:4});
    await page.mouse.up();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await page.waitForFunction(label => document.querySelector('output').textContent!==label,prev.label);
    return pose();
  };
  const home=await pose();
  const flip=async () => {
    const before=await page.locator('.globe canvas').evaluate(c=>c.toDataURL());
    await page.mouse.click(...home.marker);
    await page.waitForFunction(data=>document.querySelector('.globe canvas').toDataURL()!==data,before);
    return pose();
  };
  const back=await flip();
  assert.deepEqual(back.eye,home.eye);
  assert.deepEqual(back.marker,home.marker);
  assert.equal(back.label,home.label);
  assert.ok(back.side.every((v,i)=>Math.abs(v+home.side[i])<1e-6));
  assert.deepEqual(await flip(),home);
  const locked=await drag(54,-16,home);
  assert.deepEqual(locked.side,home.side);
  assert.notDeepEqual(locked.eye,home.eye);
  const depth=globe.width*93/224*Math.sin(8*Math.PI/180);
  const bank=18*Math.PI/180;
  assert.ok(Math.abs(home.marker[0]-globe.x-globe.width/2-depth*Math.sin(bank))<1);
  assert.ok(Math.abs(home.marker[1]-globe.y-globe.height/2-depth*Math.cos(bank))<1);
  assert.deepEqual(locked.marker,home.marker);
  await page.getByRole('button',{name:'Lock orbit',pressed:true}).click();
  assert.deepEqual(await pose(),locked);
  const free=await drag(15,48,locked);
  assert.notDeepEqual(free.side,locked.side);
  assert.notDeepEqual(free.eye,locked.eye);
  assert.deepEqual(free.marker,locked.marker);
  await page.getByRole('button',{name:'Lock orbit',pressed:false}).click();
  assert.deepEqual(await pose(),free);
  await flip();
  await page.getByRole('button',{name:'Reset orbit'}).click();
  await page.waitForFunction(label => document.querySelector('output').textContent===label,home.label);
  assert.deepEqual(await pose(),home);
  console.log('Orbit drag, plane lock, free rotation, reset: OK');
  await page.goto(url);
  await page.waitForFunction(() => window.paints >= 6, null, {timeout: 8000});
  await page.evaluate(() => window.wallpaperPropertyListener.setPaused(true));
  const draws = await page.evaluate(() => window.paints);
  const paused = await page.locator('time').innerText();
  await page.waitForTimeout(1150);
  assert.equal(await page.locator('time').innerText(), paused);
  assert.equal(await page.evaluate(() => window.paints), draws);
  await page.evaluate(() => window.wallpaperPropertyListener.setPaused(false));
  await page.waitForFunction(n => window.paints > n, draws);
  await page.waitForFunction(t => document.querySelector('time').innerText !== t, paused);
  const high = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  await high.addInitScript(() => {
    const sample = (value, unit, age = 0) => ({ value, unit, timestamp: Date.now() - age, status: 'available' });
    window.orbitSources = { telemetry: {
      subscribe(fn) {
        fn({ cpu: sample(0, '%'), gpu: sample(101, '%'), ram: sample(18, 'MB'), gpuTemp: sample(45, '°C', 6000) });
        return () => {};
      }, async start() {}, async stop() {}
    }};
  });
  await high.goto(url);
  await high.getByText('0.0', { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await high.locator('main > canvas').getAttribute('width'), '2560');
  assert.equal(await high.locator('[data-metric]').count(), 2);
  assert.equal(await high.locator('.gpu strong').innerText(), '—');
  await high.waitForSelector('canvas[data-renderer="webgl2"]');
  const modes = await high.evaluate(() => {
    const listener = window.wallpaperPropertyListener;
    const canvas = document.querySelector('canvas');
    const result = [];
    listener.applyGeneralProperties({ fps: 12 });
    for (const value of ['atlas','ultra','balanced']) {
      listener.applyUserProperties({ orbitquality: { value } });
      result.push([canvas.dataset.quality,canvas.width,canvas.dataset.fps,canvas.getContext('webgl2').getError()]);
    }
    for (const value of ['cinematic','invalid','realistic']) {
      listener.applyUserProperties({ orbitphoto: { value } });
      result.push([canvas.dataset.photo,canvas.dataset.quality,canvas.dataset.fps,canvas.getContext('webgl2').getError()]);
    }
    listener.applyUserProperties({ orbitmotion: { value: 'static' } });
    result.push([canvas.dataset.quality,canvas.dataset.fps]);
    return result;
  });
  assert.deepEqual(modes,[['atlas',1280,'5',0],['ultra',2560,'12',0],['balanced',2560,'12',0],
    ['cinematic','balanced','12',0],['cinematic','balanced','12',0],['realistic','balanced','12',0],['balanced','0']]);
  const cameras = await high.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const gl = canvas.getContext('webgl2');
    const apply = props => window.wallpaperPropertyListener.applyUserProperties(
      Object.fromEntries(Object.entries(props).map(([key,value]) => ['orbit'+key,{value}])));
    const read = () => {
      const p = gl.getParameter(gl.CURRENT_PROGRAM);
      return ['focal','film','soft','gainEV','flare','starMode'].map(name =>
        Math.round(gl.getUniform(p,gl.getUniformLocation(p,name))*100)/100);
    };
    apply({lens:'35',grade:'soft',stars:'deep',exposure:-100,glare:50,yaw:11,roll:3,horizon:5});
    const a = read();
    apply({lens:'45',grade:'film',stars:'cinematic',exposure:0,glare:100});
    apply({lens:'invalid',grade:'invalid',stars:'invalid'});
    return [a,read(),gl.getError()];
  });
  assert.deepEqual(cameras,[[2488.89,1,1,.5,.5,2],[3200,1,0,1,1,1],0]);
  await page.evaluate(() => window.wallpaperPropertyListener.applyUserProperties({ orbitmotion: { value: 'static' } }));
  const still = await page.evaluate(() => window.paints);
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.paints),still);
  assert.deepEqual(errors, []);
  console.log('7 sizes, single gauges, pause/resume, DPR 2, missing/zero/range/unit/stale: OK');
} finally {
  await browser?.close();
  server.httpServer.close();
}


