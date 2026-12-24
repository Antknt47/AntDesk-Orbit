import assert from 'node:assert/strict';

export async function verifyGlobe(browser,url) {
  const page = await browser.newPage({viewport:{width:1920,height:1080}});
  try {
    await page.addInitScript(() => {
      Date.now = () => Date.UTC(2026,11,24,12,8,30);
      const proto = CanvasRenderingContext2D.prototype;
      const draw = proto.drawImage;
      window.coastReads = 0;
      proto.drawImage = function(source,...args) {
        // Simulate an empty first readback while the large map finishes decoding.
        if (source instanceof HTMLImageElement && source.src.includes('/shore-') &&
            this.canvas.width===1024 && ++window.coastReads===1) return;
        return draw.call(this,source,...args);
      };
    });
    await page.goto(url+'?sky=static');
    await page.waitForSelector('canvas[data-renderer="webgl2"]',{timeout:10000});
    await page.evaluate(()=>window.dispatchEvent(new Event('orbitpose')));
    await page.waitForFunction(()=>window.coastReads>0,null,{timeout:4000});
    const state = await page.evaluate(async () => {
      const canvas = document.querySelector('.globe canvas');
      for(let i=0;i<3;i++) {
        window.dispatchEvent(new Event('orbitpose'));
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      const pixels=canvas.getContext('2d').getImageData(0,0,192,192).data;
      let land=0,sea=0;
      for(let i=0;i<pixels.length;i+=4) {
        if(pixels[i+3]<255) continue;
        if(pixels[i]>100) land++;
        if(pixels[i]<65) sea++;
      }
      return {reads:window.coastReads,land,sea,position:document.querySelector('.navigator output').textContent};
    });
    console.log('South Atlantic globe',state);
    assert.equal(state.position,'50.0°S  24.2°W');
    assert.ok(state.land>2500 && state.sea>14000);
    assert.equal(state.reads,2);
  } finally { await page.close(); }
}
