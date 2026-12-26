// Solar transmittance from altitude 0..96 km and local solar sine -0.2..0.4.
// Integrate through the curved atmosphere once, outside the render loop.
const width = 128, height = 64;
let table: Uint8Array | undefined;

function integrate() {
  const data = new Uint8Array(width*height*4);
  for (let y=0;y<height;y++) {
    const r = 6371+96*y/(height-1);
    for (let x=0;x<width;x++) {
      const mu = .6*x/(width-1)-.2;
      const b = r*mu;
      if (b<0 && r*r-b*b<6371**2) continue;
      const ds = (Math.sqrt(b*b+6471**2-r*r)-b)/64;
      let air=0, dust=0, ozone=0;
      for (let i=0;i<64;i++) {
        const t = (i+.5)*ds;
        const h = Math.sqrt(r*r+t*(2*b+t))-6371;
        air += Math.exp(-h/8)*ds;
        dust += Math.exp(-h/1.2)*ds;
        ozone += Math.max(0,1-Math.abs(h-25)/15)*ds;
      }
      const k = (y*width+x)*4;
      data[k] = Math.round(255*Math.exp(-.0058*air-.004*dust-.00065*ozone));
      data[k+1] = Math.round(255*Math.exp(-.0135*air-.004*dust-.00188*ozone));
      data[k+2] = Math.round(255*Math.exp(-.0331*air-.004*dust-.000085*ozone));
      data[k+3] = 255;
    }
  }
  return data;
}

// Integrate light arriving at the top of the atmosphere. The first half
// of the X axis ends on Earth; the second crosses the entire tangent chord.
const rays = 96, suns = 48, phases = 12;
const radius = 6371, outer = radius+96;
const molecular = [.0058,.0135,.0331], absorption = [.00065,.00188,.000085];
let sky: Uint8Array | undefined;

function scatterTable() {
  const direct = table ??= integrate();
  const diffuse = new Float32Array(width*height*4);
  const data = new Uint8Array(rays*suns*phases*4);
  // Shared bilinear weights for the local solar and diffuse fields.
  function sample(source: Uint8Array | Float32Array, x: number, y: number, c: number) {
    const i = (Math.floor(y)*width+Math.floor(x))*4+c;
    const j = i+width*4;
    const u = x-Math.floor(x), v = y-Math.floor(y);
    return (source[i]*(1-u)+source[i+4]*u)*(1-v)+(source[j]*(1-u)+source[j+4]*u)*v;
  }
  const sunX = (mu:number) => Math.min(width-1.00001,Math.max(0,(mu+.2)*(width-1)/.6));
  const altY = (h:number) => Math.min(height-1.00001,Math.max(0,h*(height-1)/96));

  // Integrate first-order incident radiance over a sphere. Close subsequent
  // isotropic orders with the local fraction returned by the atmosphere.
  for(let y=0;y<height;y++) {
    const r=radius+96*y/(height-1);
    for(let x=0;x<width;x++) {
      const mu=.6*x/(width-1)-.2;
      const energy=[0,0,0], feedback=[0,0,0];
      const directions=16;
      for(let i=0;i<directions;i++) {
        const up=2*(i+.5)/directions-1;
        const b=r*up;
        const ground=b*b+radius*radius-r*r;
        const end=b<0 && ground>=0 ? -b-Math.sqrt(ground) : Math.sqrt(b*b+outer*outer-r*r)-b;
        const cosine=mu*up+Math.sqrt((1-mu*mu)*(1-up*up))*Math.cos(i*2.399963);
        const trans=[1,1,1];
        for(let j=0;j<12;j++) {
          const ds=end*(2*j+1)/144;
          const t=end*j*j/144+.5*ds;
          const distance=Math.sqrt(r*r+t*(2*b+t));
          const h=distance-radius;
          const u=sunX((r*mu+t*cosine)/distance), v=altY(h);
          const air=Math.exp(-h/8), dust=.004*Math.exp(-h/1.2);
          const ozone=Math.max(0,1-Math.abs(h-25)/15);
          for(let c=0;c<3;c++) {
            const scatter=air*molecular[c]+.9*dust;
            const extinction=air*molecular[c]+dust+ozone*absorption[c];
            const pass=Math.exp(-ds*extinction);
            const weight=trans[c]*(1-pass)*scatter/extinction;
            energy[c]+=weight*sample(direct,u,v,c)/255;
            feedback[c]+=weight;
            trans[c]*=pass;
          }
        }
      }
      for(let c=0;c<3;c++) diffuse[4*(y*width+x)+c]=energy[c]/Math.max(1,directions-feedback[c]);
    }
  }

  // Curved view paths with Rayleigh and forward Henyey-Greenstein phase functions.
  for(let x=0;x<rays;x++) {
    const ground=x<rays/2;
    const q=ground ? 1-x/(rays/2-1) : (x-rays/2)/(rays/2-1);
    const r=radius+(ground?0:96*q*q);
    const b=ground ? -r*q*q : 0;
    const start=-b-Math.sqrt(b*b+outer*outer-r*r);
    const end=ground ? 0 : -start;
    const ds=(end-start)/40;
    const trans=[1,1,1];
    const sum=new Float64Array(suns*phases*3);
    for(let j=0;j<40;j++) {
      const t=start+(j+.5)*ds;
      const distance=Math.sqrt(r*r+t*(2*b+t));
      const h=distance-radius;
      const v=altY(h);
      const air=Math.exp(-h/8), dust=.004*Math.exp(-h/1.2);
      const ozone=Math.max(0,1-Math.abs(h-25)/15);
      for(let c=0;c<3;c++) {
        const rayleigh=air*molecular[c];
        const extinction=rayleigh+dust+absorption[c]*ozone;
        const pass=Math.exp(-ds*extinction);
        const weight=trans[c]*(1-pass)/extinction;
        trans[c]*=pass;
        for(let z=0;z<phases;z++) {
          const cosine=1-2*(z/(phases-1))**2;
          const mie=.9*(1-.76**2)/(1+.76**2-1.52*cosine)**1.5;
          const phase=rayleigh*.75*(1+cosine*cosine)+dust*mie;
          for(let y=0;y<suns;y++) {
            const mu=.65*y/(suns-1)-.25;
            const u=sunX((r*mu+t*cosine)/distance);
            const source=phase*sample(direct,u,v,c)/255+(rayleigh+.9*dust)*sample(diffuse,u,v,c);
            sum[(z*suns+y)*3+c]+=weight*source;
          }
        }
      }
    }
    for(let k=0;k<suns*phases;k++) {
      const p=(k*rays+x)*4;
      for(let c=0;c<3;c++) data[p+c]=Math.round(255*Math.sqrt(Math.min(1,sum[k*3+c]/4)));
      data[p+3]=Math.round(255*trans[1]);
    }
  }
  return data;
}

export function atmosphereTable(gl: WebGL2RenderingContext, slot: number) {
  const texture=gl.createTexture();
  gl.activeTexture(gl.TEXTURE0+slot);
  gl.bindTexture(gl.TEXTURE_3D,texture);
  for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D,axis,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,rays,suns,phases,0,gl.RGBA,gl.UNSIGNED_BYTE,sky ??= scatterTable());
  return texture;
}

export function solarTable(gl: WebGL2RenderingContext, slot: number) {
  const texture=gl.createTexture();
  gl.activeTexture(gl.TEXTURE0+slot);
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,table ??= integrate());
  return texture;
}
