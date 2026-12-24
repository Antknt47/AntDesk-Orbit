import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initialFlight, reversed, orbitFrame, horizonY, project, periodMs } from '../src/orbit.ts';
import { ephemeris } from '../src/ephemeris.ts';

export async function verifySky(browser, url) {
  const { stars } = JSON.parse(readFileSync('src/stars.json', 'utf8'));
  assert.equal(stars.length, 8920);
  const at = ms => orbitFrame(ms,1280,720);
  const epoch = Date.UTC(2026,11,24);
  const first = at(epoch);
  const back = reversed(initialFlight,epoch);
  const later = orbitFrame(epoch+60000,1280,720,undefined,back);
  const earlier = at(epoch-60000);
  assert.ok(later.radial.every((v,i)=>Math.abs(v-earlier.radial[i])<1e-10));
  assert.ok(later.right.every((v,i)=>Math.abs(v+earlier.right[i])<1e-10));
  for (const lens of [0,28,35,45,58,85,170]) {
    const camera = {lens, horizon:5, yaw:11, roll:0};
    const view = orbitFrame(epoch,1920,1080,camera);
    assert.ok(Math.abs(horizonY(view,960)/1080-.55) < 1e-8);
    if (lens) assert.equal(view.focalPx,1920*lens/36);
    const bank = orbitFrame(epoch,1920,1080,{...camera,roll:4});
    const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0);
    assert.ok(Math.abs(dot(bank.up,bank.right)) < 1e-8);
    for (const x of [0,960,1920]) {
      const y = horizonY(bank,x);
      const ray = bank.forward.map((v,i) =>
        v+((x-960)*bank.right[i]+(540-y)*bank.up[i])/bank.focalPx);
      assert.ok(Math.abs(dot(ray,bank.radial)/Math.hypot(...ray)+Math.sqrt(1-(6371/6771)**2)) < 1e-8);
    }
  }
  assert.ok(Math.abs(Math.hypot(...first.positionKm)-6771) < 1e-6);
  const distance = (a,b) => Math.hypot(...a.map((x,i) => x-b[i]));
  assert.ok(distance(first.forward,at(epoch+periodMs).forward) < 1e-8);
  for (const delta of [1, 1000, 60000]) {
    const expected = 2*Math.sin(Math.PI*delta/periodMs);
    assert.ok(Math.abs(distance(first.forward,at(epoch+delta).forward)-expected) < 1e-10);
  }
  const calc = ephemeris();
  const phase = state => (1-state.light.reduce((sum,x,i) => sum+x*state.moon[i],0))/2;
  assert.ok(phase(calc(first)) > .95);
  assert.ok(phase(calc(at(Date.UTC(2026,11,9)))) < .05);
  const page = await browser.newPage({ viewport: { width:1280, height:720 } });
  await page.addInitScript(() => {
    const params = new URLSearchParams(location.search);
    Date.now = () => Number(params.get('utc'));
    const proto = WebGL2RenderingContext.prototype;
    const draw = proto.drawArrays;
    proto.drawArrays = function (...args) {
      draw.apply(this,args);
      if (args[0] !== this.TRIANGLES) return;
      if (params.has('airglow')) {
        // Sample the center tangent, rejecting isolated stars in each strip.
        window.airglow = [3,15,30,65].map(height => {
          const row = new Uint8Array(17*4);
          this.readPixels(632,360+height,17,1,this.RGBA,this.UNSIGNED_BYTE,row);
          return [0,1,2].map(c => row.filter((_,i) => i%4 === c).sort()[8]);
        });
        return;
      }
      if (params.has('surface')) {
        const pixels = new Uint8Array(1280*255*4);
        this.readPixels(0,0,1280,255,this.RGBA,this.UNSIGNED_BYTE,pixels);
        let lights = 0, brightness = 0;
        for (let i=0;i<pixels.length;i+=4) {
          if (pixels[i]>105 && pixels[i]>pixels[i+2]*1.5) lights++;
          brightness += pixels[i+1];
        }
        const limb = new Uint8Array(10*4);
        this.readPixels(640,355,1,10,this.RGBA,this.UNSIGNED_BYTE,limb);
        const blue = limb.filter((_,i) => i%4 === 2);
        const step = Math.max(...blue.slice(1).map((v,i) => Math.abs(v-blue[i])));
        window.surface = { lights, brightness, step, error: this.getError() };
        return;
      }
      const rgba = new Uint8Array(4);
      this.readPixels(Number(params.get('x')),719-Number(params.get('y')),1,1,this.RGBA,this.UNSIGNED_BYTE,rgba);
      window.pixel = [...rgba];
    };
  });
  for (const [name,minute,visible] of [['moon',6,false],['moon',12,true],['sun',52,false],['sun',58,true]]) {
    const frame = at(epoch+minute*60000);
    const point = project(calc(frame)[name],frame);
    assert.equal(point.y < horizonY(frame,point.x),visible);
    await page.goto(url+'?sky=static&utc='+frame.utcMs+'&x='+Math.floor(point.x)+'&y='+Math.floor(point.y));
    await page.waitForFunction(() => window.pixel, null, {timeout:8000});
    const rgb = await page.evaluate(() => window.pixel.slice(0,3));
    assert.equal(Math.min(...rgb)>165,visible,name+' '+minute+' '+rgb);
    if (visible) await page.screenshot({path:'publish/test-images/'+name+'.png'});
  }
  // The hidden Sun must not paint a warm spot on the foreground ocean.
  const before = at(Date.parse('2026-04-28T00:58:06Z'));
  const spot = project(calc(before).sun,before);
  assert.ok(spot.y > horizonY(before,spot.x)+20);
  await page.goto(url+'?sky=static&utc='+before.utcMs+'&x='+Math.floor(spot.x)+'&y='+Math.floor(spot.y));
  await page.waitForFunction(() => window.pixel, null, {timeout:8000});
  const ocean = await page.evaluate(() => window.pixel.slice(0,3));
  assert.ok(ocean[2] > ocean[0]+25,'Expected blue ocean below the limb '+ocean);
  // Sample off the disk, above the limb, before and after first light.
  const sunrise = Date.parse('2026-04-28T00:59:00Z');
  const glow = [];
  for (const utc of [sunrise-20000,sunrise]) {
    await page.goto(url+'?sky=static&utc='+utc+'&x=827&y=324');
    await page.waitForFunction(() => window.pixel, null, {timeout:8000});
    glow.push(await page.evaluate(() => window.pixel.slice(0,3)));
  }
  const [hidden,visible] = glow;
  assert.ok(visible[0] > hidden[0]+80 && visible[0] > visible[2]+45,
    'Expected warm solar glare only after emergence '+JSON.stringify(glow));
  // Verify packed geography at known locations, including a lake above sea level.
  const geography = await page.evaluate(async () => {
    const sample = async (name,coords) => {
      const image = new Image();
      image.src = performance.getEntriesByType('resource').find(r => r.name.includes('/'+name+'-')).name;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d');
      return coords.map(([lon,lat]) => {
        const x = Math.floor((180+lon)*image.width/360), y = Math.floor((90-lat)*image.height/180);
        ctx.drawImage(image,x,y,1,1,0,0,1,1);
        return [...ctx.getImageData(0,0,1,1).data].slice(0,2);
      });
    };
    return {
      coast: await sample('shore',[[-145,0],[-87,44],[87,28]]),
      slopes: await sample('slopes',[[-145,0],[10,46]])
    };
  });
  const [pacific,lake,mountain] = geography.coast;
  assert.ok(pacific[0]>128 && pacific[1]>150 && lake[0]>128 && mountain[0]<128);
  assert.deepEqual(geography.slopes[0],[128,128]);
  assert.ok(geography.slopes[1][0]>128 && geography.slopes[1][1]<128);
  const samples = [];
  for (const time of ['12-29T17:52','09-12T05:06','09-12T05:07']) {
    await page.goto(url+'?sky=static&surface&utc='+Date.parse('2026-'+time+':00Z'));
    await page.waitForFunction(() => window.surface, null, {timeout:10000});
    const sample = await page.evaluate(() => window.surface);
    assert.equal(sample.error,0);
    samples.push(sample);
  }
  const [night,dawn,morning] = samples;
  const profiles = [];
  for (const time of ['00:46:00','00:56:15','01:22:00']) {
    await page.goto(url+'?sky=static&airglow&utc='+Date.parse('2026-04-28T'+time+'Z'));
    await page.waitForFunction(() => window.airglow);
    profiles.push(await page.evaluate(() => window.airglow));
  }
  const [[edge,lower,green,red],[blue],day] = profiles;
  assert.ok(lower[1] >= 7 && green[1] > lower[1]+8 && green[1] > green[0]);
  assert.ok(red[0] > red[1] && blue[2] > edge[2]+8);
  assert.ok(day[2][1] < green[1]);
  assert.ok(night.step < 48, 'Night limb has a single-pixel brightness spike');
  assert.ok(night.lights > 100 && dawn.lights > morning.lights);
  assert.ok(morning.brightness > dawn.brightness && dawn.brightness > night.brightness);
  console.log('Night, dawn and morning ground samples', samples);
  await page.close();
  console.log('Catalog, orbit continuity, lunar phases, Sun and Moon visibility/occultation: OK');
}
