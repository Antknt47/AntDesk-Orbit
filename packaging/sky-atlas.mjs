// Offline Atlas mip level of ESO/S. Brunier eso0932a (CC BY 4.0).
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/eso0932a.jpg',import.meta.url));
const browser = await chromium.launch({channel:'msedge',args:['--disable-gpu']});
try {
  const page = await browser.newPage();
  const data = await page.evaluate(async src=>{
    const plate = new Image();
    plate.src = src;
    await plate.decode();
    if(plate.naturalWidth!==6000 || plate.naturalHeight!==3000)throw Error('Unexpected sky dimensions');
    const canvas=document.createElement('canvas');
    canvas.width=2048;
    canvas.height=1024;
    const ctx=canvas.getContext('2d');
    ctx.scale(2048/6000,2048/6000);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(plate,0,0);
    // Bake the same two planet masks as the full-resolution renderer.
    for(const [x,y,r,shift] of [[1851,2472,68,142],[2776,1776,36,-84]]){
      const patch=document.createElement('canvas');
      patch.width=patch.height=2*r;
      const p=patch.getContext('2d');
      p.drawImage(plate,x-r+shift,y-r,2*r,2*r,0,0,2*r,2*r);
      const edge=p.createRadialGradient(r,r,r*.64,r,r,r);
      edge.addColorStop(0,'#fff');
      edge.addColorStop(1,'transparent');
      p.globalCompositeOperation='destination-in';
      p.fillStyle=edge;
      p.fillRect(0,0,2*r,2*r);
      ctx.drawImage(patch,x-r,y-r);
    }
    return canvas.toDataURL('image/jpeg',.94).split(',')[1];
  },'data:image/jpeg;base64,'+source.toString('base64'));
  writeFileSync(new URL('../src/sky-atlas.jpg',import.meta.url),Buffer.from(data,'base64'));
}finally{
  await browser.close();
}
