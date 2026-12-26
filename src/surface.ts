import matches from './sky-matches.json';
import { aperture } from './aperture';
import { atmosphereTable, solarTable } from './atmosphere';
import { extremeShader } from './extreme';
import { cloudShader } from './clouds';
import type { look, Photography, Quality } from './quality';
import { ephemeris } from './ephemeris';
import type { OrbitFrame } from './orbit';

// Remove the two fixed planet images from the 6000 x 3000 ESO plate before
// building mipmaps. Feather adjacent sky into each footprint once per upload.
function maskPlanets(gl: WebGL2RenderingContext, plate: HTMLImageElement, size:number) {
  if (plate.naturalWidth!==6000 || plate.naturalHeight!==3000) return;
  const patch = document.createElement('canvas');
  for (const [x,y,r,shift] of [[1851,2472,68,142],[2776,1776,36,-84]]) {
    patch.width=patch.height=2*r;
    // Crop on the CPU. Accelerating this tiny patch can upload the whole 6K plate.
    const ctx=patch.getContext('2d',{willReadFrequently:true})!;
    ctx.drawImage(plate,x-r+shift,y-r,2*r,2*r,0,0,2*r,2*r);
    const edge=ctx.createRadialGradient(r,r,r*.64,r,r,r);
    edge.addColorStop(0,'#fff');
    edge.addColorStop(1,'transparent');
    ctx.globalCompositeOperation='destination-in';
    ctx.fillStyle=edge;
    ctx.fillRect(0,0,2*r,2*r);
    ctx.globalCompositeOperation='destination-over';
    ctx.drawImage(plate,x-r,y-r,2*r,2*r,0,0,2*r,2*r);
    const scale=size/plate.naturalWidth;
    const x0=Math.round((x-r)*scale),y0=Math.round((y-r)*scale);
    let pixels=patch;
    if(scale<1){
      pixels=document.createElement('canvas');
      pixels.width=Math.round((x+r)*scale)-x0;
      pixels.height=Math.round((y+r)*scale)-y0;
      pixels.getContext('2d',{willReadFrequently:true})!.drawImage(patch,0,0,pixels.width,pixels.height);
    }
    gl.texSubImage2D(gl.TEXTURE_2D,0,x0,y0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  }
}

// Resolve the plate once at upload. Store isolated maxima at subpixel centroids,
// so interpolation cannot draw bridges between adjacent photographic samples.
function resolvePeaks(ctx:CanvasRenderingContext2D) {
  const {width:w,height:h}=ctx.canvas;
  const pixels=ctx.getImageData(0,0,w,h).data;
  const light=new Uint8Array(w*h);
  for(let i=0;i<light.length;i++)light[i]=(pixels[4*i]+2*pixels[4*i+1]+pixels[4*i+2])>>2;
  const scale=w/6000;
  for(const [x,y,r] of [[1851,2472,70],[2776,1776,38],...matches.map(([,x,y])=>[x,y,5])]){
    for(let j=Math.floor((y-r)*scale);j<(y+r)*scale;j++){
      const dx=Math.sqrt(Math.max(0,(r*scale)**2-(j-y*scale)**2));
      // Mark excluded centers without changing their neighbours' background.
      for(let k=Math.floor(x*scale-dx);k<Math.ceil(x*scale+dx);k++)pixels[4*(j*w+k)+3]=0;
    }
  }
  let data=new Float32Array(520000*6), n=0;
  const ring=[-2,2,-2*w,2*w,-2*w-2,-2*w+2,2*w-2,2*w+2];
  for(let y=2;y<h-2;y++){
    const lat=Math.PI*(.5-(y+.5)/h);
    for(let x=2;x<w-2;x++){
      const i=y*w+x, v=light[i];
      if(v<34 || v<=light[i-1] || v<light[i+1] || v<=light[i-w] || v<light[i+w] ||
         v<=light[i-w-1] || v<=light[i-w+1] || v<light[i+w-1] || v<light[i+w+1])continue;
      const bg=(light[i-2]+light[i+2]+light[i-2*w]+light[i+2*w]+
        light[i-2*w-2]+light[i-2*w+2]+light[i+2*w-2]+light[i+2*w+2])/8;
      const contrast=v-bg;
      if(contrast<18 || !pixels[4*i+3])continue;
      // Measure chroma relative to the surrounding sky, not the colour of a single pixel.
      let mass=0,dx=0,dy=0,rg=0,blue=0;
      for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
        const weight=Math.max(0,light[i+j*w+k]-bg);
        mass+=weight; dx+=k*weight; dy+=j*weight;
        const p=4*(i+j*w+k);
        rg+=weight*(pixels[p]-pixels[p+1]);
        blue+=weight*(pixels[p+2]-pixels[p+1]);
      }
      const lon=Math.PI*(1-2*(x+.5+dx/mass)/w), dec=lat-Math.PI*dy/(h*mass);
      const a=Math.cos(lon)*Math.cos(dec), b=Math.sin(lon)*Math.cos(dec), c=Math.sin(dec);
      if(n===data.length){
        const larger=new Float32Array(2*n); larger.set(data); data=larger;
      }
      data[n++]=-.00183018*a+.48021005*b-.87715162*c;
      data[n++]=-.89094650*a-.39910294*b-.21663604*c;
      data[n++]=-.45410460*a+.78109867*b+.42857191*c;
      data[n++]=Math.min(1,(contrast-18)/170);
      let skyRG=0,skyBG=0;
      for(const offset of ring){
        const p=4*(i+offset);
        skyRG+=pixels[p]-pixels[p+1];
        skyBG+=pixels[p+2]-pixels[p+1];
      }
      const scale=1/(contrast+36);
      data[n++]=(rg/mass-skyRG/8)*scale;
      data[n++]=(blue/mass-skyBG/8)*scale;
    }
  }
  return data.subarray(0,n);
}

export function surface(gl: WebGL2RenderingContext, image: HTMLImageElement, night: HTMLImageElement, clouds: HTMLImageElement, shore: HTMLImageElement, slopes: HTMLImageElement, quality: Quality, textureLimit: number, panorama?: HTMLImageElement, detailMap?: HTMLImageElement) {
  const extreme = quality === 'extreme';
  const hybrid = extreme && panorama?.naturalWidth===6000 && panorama.naturalHeight===3000;
  const detailed = extreme || quality === 'ultra';
  const program = gl.createProgram()!;
  function attach(type: number, code: string) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader)!);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    void main() {
      vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
      gl_Position = vec4(p,0.,1.);
    }`);
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    #define HYBRID ${hybrid ? 1 : 0}
    #define TERRAIN ${shore.naturalWidth && slopes.naturalWidth ? 1 : 0}
    #define ATLAS ${quality === 'atlas' ? 1 : 0}
    #define ULTRA ${detailed ? 1 : 0}
    #define EXTREME ${extreme ? 1 : 0}
    uniform vec3 forward, right, up, eye, light;
    uniform vec4 sun, moon;
    uniform vec2 center;
    uniform float focal, angle, cinema;
    uniform float film, soft, gainEV, flare, ghostGain, starMode, lightMotion;
    uniform mat3 eqd;
    uniform sampler2D apertureMap;
    uniform sampler2D earth, lights, cloudMap, grain, shoreMap, slopeMap;
    out vec4 color;

    uniform bool showPhoto;
    uniform sampler2D skyPhoto;
    #define SKY_DETAIL ${hybrid && detailMap ? 1 : 0}
    #if SKY_DETAIL
    uniform sampler2D skyDetail;
    #endif
    const float portrait=.82;
    const float nebula=.74;
    const float limbArt=1.;
    vec3 skyLevel(vec2 uv, int level) {
      vec2 size = vec2(textureSize(skyPhoto,level));
      vec2 pos = uv*size-.5;
      vec2 t = fract(pos), s = 1.-t;
      vec2 outer0 = s*s*s/6., outer1 = t*t*t/6.;
      vec2 left = outer0 + (4.-6.*t*t+3.*t*t*t)/6.;
      vec2 base = floor(pos)+.5;
      vec2 a = (base-outer0/left)/size;
      vec2 b = (base+1.+outer1/(1.-left))/size;
      float mip = float(level);
      vec3 top = mix(textureLod(skyPhoto,vec2(b.x,a.y),mip).rgb,
                     textureLod(skyPhoto,a,mip).rgb,left.x);
      vec3 bottom = mix(textureLod(skyPhoto,b,mip).rgb,
                        textureLod(skyPhoto,vec2(a.x,b.y),mip).rgb,left.x);
      return mix(bottom,top,left.y);
    }

    // J2000 to ESO/S. Brunier eso0932a. Fit the panorama rotation against
    // the 700 brightest HYG stars. The image runs towards decreasing longitude.
    vec3 photographedSky(vec3 ray) {
      vec3 g = mat3(-.00183018,.48021005,-.87715162,
                    -.89094650,-.39910294,-.21663604,
                    -.45410460,.78109867,.42857191)*ray;
      vec2 uv = .5-vec2(atan(g.y,g.x)/6.28318531,asin(clamp(g.z,-1.,1.))/3.14159265);
      // Explicit footprint avoids a blurred meridian at the longitude wrap.
      float width = float(textureSize(skyPhoto,0).x);
      float lod = max(0.,log2(width/(6.28318531*focal*max(.025,length(g.xy)))));
      int level = int(lod);
      #if HYBRID
      // Keep point sources separate from medium-scale emission and absorption.
      vec3 middle=skyLevel(uv,3);
      vec3 coarse=skyLevel(uv,5);
      vec3 fine=skyLevel(uv,2);
      // Limit isolated highlights before boosting the dust lanes. Fade near the poles.
      vec3 detail=clamp(fine-middle,vec3(-.055),vec3(.038));
      vec3 band=clamp(middle-coarse,vec3(-.10),vec3(.085));
      vec3 dust=middle+nebula*(detail*.90+band*.56)*(1.-smoothstep(1.5,3.,lod));
      if(lod>3.) dust=mix(dust,textureLod(skyPhoto,uv,lod).rgb,smoothstep(3.,4.,lod));
      #if SKY_DETAIL
      // Restore the signed star-suppressed band in luminance only, before compositing.
      float footprint=max(lod,0.);
      float structure=textureLod(skyDetail,uv,footprint).r-128./255.;
      structure*=1.-smoothstep(.7,2.6,footprint);
      #endif
      vec3 field=dust;
      #else
      vec3 field = skyLevel(uv,level);
      if (fract(lod)>.0001) field = mix(field,skyLevel(uv,level+1),fract(lod));
      vec3 dust = textureLod(skyPhoto,uv,max(lod,2.5)).rgb;
      #endif
      // Separate the broad photographic dust lanes from stellar cores.
      vec3 tint = vec3(.2126,.7152,.0722);
      float luma = dot(field,tint);
      float local = dot(dust,tint);
      float strength = .65+.35*starMode;
      float peak = max(0.,luma-local);
      // Preserve faint stars across a wide field without enlarging their
      // photographic halos on a long lens.
      float wide = 1.-smoothstep(.9,2.25,focal/(2.*center.y));
      float point = peak*mix(.065+1.12*luma*luma,.75+.57*luma*luma,wide)*strength;
      vec3 diffuse = max(vec3(0.),mix(vec3(local),dust,.65)-.047);
      vec3 tintStar = mix(vec3(luma),field,.42)/max(.01,luma);
      vec3 original = mix(vec3(.005,.011,.024),vec3(.017,.018,.022),wide)
             +diffuse*vec3(.245,.222,.258)*strength
             +tintStar*point;
      // Keep the original display-referred luma and apply only chroma changes.
      // Use the same samples for stellar colour and for the broad dust lanes.
      float art = smoothstep(0.,1.7,starMode);
      vec3 shade = mix(vec3(.54,.67,1.10),vec3(1.14,.94,.78),smoothstep(.09,.49,local));
      vec3 cloud = max(vec3(0.),local-.041)*mix(vec3(1.),shade,art)
                  + (dust-local)*(.97+1.25*art);
      float red = smoothstep(.012,.14,dust.r-max(dust.g,dust.b));
      cloud += vec3(.25,.02,.065)*red*art;
      vec3 star = mix(vec3(luma),field,.82)/max(.01,luma);
      vec3 graded = vec3(.003,.004,.008)+cloud*(.255+.094*starMode)+star*point;
      float y = dot(original,tint);
      #if HYBRID
      // Redistribute unresolved starlight into the surrounding photographic field.
      float fieldLight=max(0.,local-.047);
      float density=smoothstep(.13,.58,local);
      y+=fieldLight*(.009+portrait*.042+nebula*(.015+.14*density))*strength;
      #if SKY_DETAIL
      float delta=structure*mix(.066,.218,smoothstep(.055,.40,local));
      y+=delta*min(1.,.64*y/max(.0001,abs(delta)));
      #endif
      float emission=smoothstep(.018,.105,dust.r-.5*(dust.g+dust.b));
      vec3 pigment=vec3(.23,.035,.065)*emission+vec3(.005,.028,.085)*(1.-density);
      graded+=nebula*fieldLight*(pigment+clamp(dust-local,-.08,.08)*1.75);
      #endif
      vec3 chroma = graded-dot(graded,tint);
      // Uniformly limit saturation near black and white to avoid hue clipping.
      float low = max(.00001,-min(chroma.r,min(chroma.g,chroma.b)));
      float high = max(.00001,max(chroma.r,max(chroma.g,chroma.b)));
      float scale = clamp(min(.94*y/low,(1.-y)/high),0.,1.);
      return vec3(y)+scale*chroma;
    }
    ${cloudShader}
    ${extremeShader}
    #if EXTREME
    // Differentiate a phase-modulated height field in Earth-fixed kilometres.
    // The phase footprint fades unresolved crests into the slope distribution.
    vec3 waveSlope(vec3 km, vec3 px, vec3 py, vec3 k, vec3 bend) {
      float warp=dot(km,bend);
      vec3 gradient=k+1.75*cos(warp)*bend;
      vec2 phaseStep=vec2(dot(gradient,px),dot(gradient,py));
      float filterWeight=1.-smoothstep(.60,2.05,length(phaseStep)+.5*max(abs(dot(bend,px)),abs(dot(bend,py))));
      return gradient*(cos(dot(km,k)+1.75*sin(warp))*filterWeight);
    }

    vec3 oceanSlope(vec3 base, vec3 px, vec3 py) {
      vec3 km=base*6371.;
      vec3 slope=waveSlope(km,px,py,vec3(.104,-.036,.076),vec3(.034,.055,-.018))*.019;
      slope+=waveSlope(km,px,py,vec3(-.176,.162,.084),vec3(.08,.037,-.092))*.012;
      slope+=waveSlope(km,px,py,vec3(.46,-.155,.364),vec3(-.10,-.19,.09))*.006;
      return slope-base*dot(slope,base);
    }

    // Gaussian slope density inspired by Cox-Munk. Wind is synthetic (m/s).
    float seaGlint(vec2 slopes, vec2 windDir, float wind, float footprintKm) {
      float speed=2.+9.*wind;
      vec2 variance=vec2(.00316*speed,.003+.00192*speed);
      variance+=.0025+.004*smoothstep(.7,5.,footprintKm);
      vec2 s=vec2(dot(slopes,windDir),dot(slopes,vec2(-windDir.y,windDir.x)));
      float exponent=dot(s*s,1./variance);
      return .016*inversesqrt(variance.x*variance.y)*exp(-.5*exponent);
    }
    #endif
    // Approximate pairs of lens reflections along the optical axis.
    vec3 reflection(vec2 offset, float size, vec3 tint, float aperture) {
      vec2 q = offset/size;
      vec2 a = abs(mat2(.978148,-.207912,.207912,.978148)*q);
      float hexagon = max(a.x,.5*a.x+.8660254*a.y);
      float r = mix(length(q),hexagon,aperture);
      vec3 edge = vec3(r)+vec3(.046,0.,-.046)*aperture;
      vec3 disk = 1.-smoothstep(vec3(.52),vec3(1.16),edge);
      return tint*disk*(.67+.46*smoothstep(.34,.82,r));
    }

    // Fixed 12-degree aperture rotation. Interpolate between convolved solar disks.
    vec3 diffraction(vec2 d, float exposed, float low) {
      vec2 pixel = d*focal;
      float extent = center.y*.245;
      if (dot(pixel,pixel)>=extent*extent) return vec3(0.);
      vec2 uv = abs(mat2(.978148,-.207912,.207912,.978148)*pixel)/extent;
      uv = (uv*94.+.5)/vec2(96.,192.);
      vec3 small = textureLod(apertureMap,uv,0.).rgb;
      vec3 large = textureLod(apertureMap,uv+vec2(0.,.5),0.).rgb;
      float radius = sun.w*focal*94./extent*sqrt(exposed);
      vec3 energy = mix(small*small,large*large,smoothstep(2.,13.,radius)*.66);
      float core = smoothstep(.55,1.3,length(d)/sun.w);
      return energy*core*mix(vec3(1.,.95,.89),vec3(1.,.78,.49),low);
    }

    float lensTransmission(float along) {
      float tangent = 6371.*(length(eye-along*sun.xyz)-1.);
      if (along>=0. || tangent>=16.) return 1.;
      float cover = textureLod(cloudMap,cloudUV(eye-along*sun.xyz),3.).r;
      return 1.-(.12+.56*cover)*(1.-smoothstep(0.,16.,tangent));
    }

    vec3 lensGhosts(vec2 pos, vec2 source, float zoom) {
      vec2 frame = abs(source)*focal/center;
      float weight = ghostGain*(1.-smoothstep(.93,1.18,max(frame.x,frame.y)));
      vec2 a = source*zoom;
      float reach = length(a);
      weight *= smoothstep(.015,.135,reach);
      if (weight<=0.) return vec3(0.);
      vec2 u = a/max(reach,.00001);
      vec2 q = vec2(dot(pos,u),dot(pos,vec2(-u.y,u.x)))*zoom;
      if (abs(q.y)>.075 || q.x < -.89*reach-.06 || q.x > reach+.085) return vec3(0.);
      vec2 x = vec2(reach,0.);
      vec3 g = reflection((q-.67*x)*vec2(.85,1.08),.055,vec3(.45,.235,.095),.32);
      g += reflection(q-.39*x,.014,vec3(.43,.79,1.),.45);
      g += reflection(q-.14*x,.006,vec3(.86,.94,1.),0.);
      g += reflection(q-.085*x,.004,vec3(.49,.54,.57),0.);
      g += reflection((q+.36*x)*vec2(.96,1.12),.027,vec3(.30,.55,.62),.78);
      g += reflection(q+.78*x,.012,vec3(.94,.83,.66),.1);
      return g*weight*smoothstep(-.62,-.32,pos.y*focal/center.y);
    }

    // Soft shoulder for additive highlights in the display-referred texture pass.
    vec3 compress(vec3 c, float meter) {
      #if EXTREME
      if (cinema>.5 && film>.5) {
        // A single exposure for the entire frame. Lift dusk midtones while
        // limiting bright cloud tops with a continuous, hue-preserving shoulder.
        c=max(c*gainEV,vec3(0.));
        float y=dot(c,vec3(.2126,.7152,.0722));
        float lift=(meter-1.)/(1.+1.30*y);
        c*=1.+lift*(.46+.65*smoothstep(.026,.22,y));
        float warm=smoothstep(.10,.64,y);
        c*=mix(vec3(.96,1.,1.025),vec3(1.04,1.015,.925),warm);
        float peak=max(c.r,max(c.g,c.b));
        float knee=.54-.10*soft;
        float spread=.945-.085*soft-knee;
        float excess=max(0.,peak-knee);
        float mapped=min(peak,knee)+spread*excess/(spread+excess);
        vec3 chroma=c/max(.00001,peak);
        // Let green catch up before blue in warm highlights. Only the solar
        // core approaches neutral white; preserve the hue of bright clouds.
        vec3 rolloff=min(c,vec3(knee));
        vec3 over=max(vec3(0.),c-knee);
        rolloff+=spread*over/(spread+over);
        vec3 shoulder=mix(mapped*chroma,rolloff,.86);
        return mix(shoulder,vec3(mapped),smoothstep(4.,11.,peak)*.84);
      }
      #endif
      c *= gainEV;
      if (film > .5) {
        // Split-tone midtones without lifting black or clipping the solar core.
        float y = dot(c,vec3(.2126,.7152,.0722));
        float warm = smoothstep(.18,.72,y);
        c *= mix(vec3(.91,1.,1.085),vec3(1.045,1.,.94),warm);
        c *= 1.+(.10-.065*soft)*(warm-.5);
        float knee = .57-.11*soft;
        float range = .925-.095*soft-knee;
        vec3 excess = max(c-knee,0.);
        return min(c,knee)+range*excess/(range+excess);
      }
      vec3 peak = max(c-.72,0.);
      return min(c,.72)+.28*peak/(peak+.28);
    }

    void main() {
      vec2 p = (gl_FragCoord.xy-center)/focal;
      vec3 ray = normalize(forward + right*p.x + up*p.y);
      float b = dot(eye,ray);
      float det = b*b - dot(eye,eye) + 1.;
      // Signed distance in physical pixels, independent of the limb slope.
      float edge = max(.000001, length(vec2(dFdx(det),dFdy(det))));
      float distancePx = det/edge;
      float incidence = sqrt(max(0.,det));
      float meter=1.;
      #if EXTREME
      float sunDip=dot(eye,sun.xyz)+sqrt(dot(eye,eye)-1.);
      vec2 weather=vec2(0.);
      if(sunDip>-.40 && det>-.16) weather=weatherField(eye-b*ray)*smoothstep(-.40,-.23,sunDip);
      float duskExposure=exp(-abs(sunDip)*7.)*smoothstep(-.14,.02,sunDip);
      if(duskExposure>.001 && cinema>.5 && film>.5) {
        vec2 field=weatherField(eye-forward*dot(eye,forward)*.76);
        meter+=duskExposure*(.42-.09*field.x+.06*field.y);
      }
      #endif
      // Only a few pixels of high cloud extend above the solid limb.
      float shadow = 0.;
      vec4 vapor = vec4(0.);
      #if EXTREME
      float cloudRange=0.;
      #endif
      if (b < 0. && det > -.005-edge) {
        // Share one latitude estimate across this ray shell and shadow taps.
        vec2 polar = (eqd*(eye-ray*(b+incidence))).xy;
        float latitudeSpan = length(polar);
        pixelScale = 1./clamp(3.2*latitudeSpan,.32,1.);
        polarDetail = smoothstep(.006,.15,latitudeSpan);
        #if EXTREME
        vapor = march(ray,b,det,edge,weather,shadow,cloudRange);
        #else
        vapor = cloudLayers(ray,b,det,edge);
        #endif
      }
      vec3 normal = normalize(eye - ray*(b + incidence));
      float elevation = dot(normal,sun.xyz);
      float footprint = max(1.e-8,(-b-incidence)/(6.2831853*focal*max(.02,incidence)));
      #if !EXTREME
      if (b < 0. && distancePx > -1. && elevation > 0.) {
        shadow = (1.-transmission(normal,-1,footprint))*smoothstep(0.,.012,elevation);
      }
      #endif
      float glare = length(ray-sun.xyz)/sun.w;
      float lunar = length(ray-moon.xyz)/moon.w;
      float sunWidth = max(.00001,.65*fwidth(glare));
      float moonWidth = max(.00001,.65*fwidth(lunar));
      float h = dot(normalize(eye-b*ray),sun.xyz);
      float limbDay = smoothstep(-.16,.045,h);
      float twilight = exp(-abs(h+.015)*13.);
      float altitude = b < 0. ? 6371.*(sqrt(max(1.,1.-det))-1.) : 1.e5;
      float along = dot(eye,sun.xyz);
      float clearance = along+sqrt(dot(eye,eye)-1.);
      float visible = smoothstep(-sun.w,sun.w,clearance);
      float low = exp(-abs(clearance)*9.);
      float angleSun = glare*sun.w;
      float exposure = smoothstep(-.16,.09,along);
      float onAxis = dot(forward,sun.xyz);
      float direct = visible*smoothstep(.45,.88,onAxis);
      float adaptation = max(exposure,direct*.84);
      float nearSun = exp(-angleSun*3.);
      vec3 gold = vec3(1.,.52,.105);
      vec3 optics = vec3(0.);
      if (direct > 0.) {
        vec2 axis = vec2(dot(right,sun.xyz),dot(up,sun.xyz))/onAxis;
        // Keep the flare footprint in screen space as the lens changes.
        float zoom = max(1.,focal/(center.y*1.73205));
        vec2 d = (p-axis)*zoom;
        float radius = length(d*vec2(.78,1.24));
        float veil = exp(-radius*6.5);
        float shaft = d.x*8./(.12+radius);
        float rays = 1.+.015*sin(shaft)*sin(shaft*1.7)*smoothstep(.0,.14,d.y);
        optics = mix(vec3(.84,.90,1.),gold,low)*veil*(.18+1.22*low)*rays;
        float haloAngle = max(0.,angleSun-sun.w)*zoom+sun.w;
        optics += vec3(1.,.86,.54)*(1.6*exp(-haloAngle*24.)+2.8*exp(-haloAngle*90.));
        optics *= direct*(.48+.52*smoothstep(-.14,.0,d.y));
        optics += cinema*direct*vec3(.42,.20,.035)*low*exp(-radius*4.8);
        #if EXTREME
        // Keep the small optical core. Let the atmospheric column carry the broad glow.
        optics *= (.26+.55*exp(-radius*38.))*mix(1.,.27,smoothstep(-1.,9.,distancePx));
        #endif
        optics *= flare*(1.-.44*film-.22*soft);
        float lensLight = direct*lensTransmission(along);
        // Keep the solar core and diffraction behind the limb. Detached lens
        // reflections are sensor effects and fade with the visible source only.
        float skySide = b<0. ? 1.-smoothstep(-1.,1.5,distancePx) : 1.;
        optics *= mix(skySide,1.,smoothstep(1.,4.,clearance/sun.w));
        float coreLight = lensLight*skySide;
        if (ghostGain>0.) optics += lensLight*lensGhosts(p,axis,zoom);
        float burst = (.20+1.18*cinema)*(.12+.88*low*low)*flare;
        optics += coreLight*burst*diffraction(p-axis,visible,low);
        // Spread a clipped highlight locally, without lifting the whole ocean.
        if (glare<6.) {
          float edge = max(0.,glare-.68);
          float bloom = exp(-edge*edge*.74)*(1.-smoothstep(4.,6.,glare));
          optics += vec3(1.,.86,.60)*coreLight*flare*cinema*bloom*(.52+1.65*low);
        }
      }
      // Approximate tangent columns for molecular and aerosol scattering.
      float thin = exp(-altitude/14.);
      float dense = exp(-altitude/5.);
      float forwardGlow = twilight*(.08+1.45*nearSun*nearSun);
      vec3 rayleigh = vec3(.075,.43,.92)*limbDay;
      vec3 mie = vec3(1.,.52,.16)*forwardGlow;
      vec3 glow = rayleigh*thin + (mie+vec3(.46,.48,.42)*limbDay)*dense;
      float sunsetWeight=low*nearSun*smoothstep(-.045,.008,clearance)*smoothstep(.45,.88,onAxis);
      #if EXTREME
      // Apply the same spectral path model on both sides of the limb.
      vec4 pathLight=atmosphere(det<0.,altitude,incidence,det<0.?h:elevation,dot(ray,sun.xyz));
      vec3 sunsetTint=mix(vec3(1.,.44,.105),duskTint(weather),.24*cinema);
      if(altitude<96. && b<0.) {
        float amber=low*pow(nearSun,1.45);
        float highAir=smoothstep(9.,40.,altitude);
        vec3 column=pathLight.rgb*(.32+1.05*amber);
        // Grade the forward aerosol lobe separately from the upper blue limb.
        float goldMix=cinema*sqrt(amber)*(1.-highAir*.40);
        column=mix(column,vec3(1.,.61,.23)*max(column.r,column.b),goldMix);
        float tail=exp(-altitude/32.)*(1.-smoothstep(56.,96.,altitude));
        vec3 aureole=sunsetTint*tail*sunsetWeight*(1.+cinema*(.30*weather.y-.24*weather.x));
        glow=.42*glow+column+aureole*(.32+1.94*nearSun*nearSun);
      }
      if(b<0. && det<0.) {
        // Widen the film highlight into the sky, never across the cloud foreground.
        float feather=smoothstep(0.,13.,altitude)*exp(-altitude/71.);
        float spread=exp(-angleSun*angleSun*(24.-7.*weather.y+5.*weather.x));
        glow+=cinema*sunsetTint*sunsetWeight*spread*feather*(1.85-.35*weather.x);
      }
      #endif
      // A ray below the emission peak still crosses the luminous shell.
      // Approximate the shorter slant column and attenuate it near the ground.
      float nightWeight = 1.-smoothstep(-.26,-.09,h);
      vec3 nightHaze = vec3(0.);
      if (nightWeight > 0. && altitude < 500.) {
        vec3 tangent = normalize(eye-b*ray);
        float wave = sin(dot(tangent,vec3(23.,-13.,31.)));
        float warmth = .5+.5*sin(dot(tangent,vec3(-12.,19.,7.)));
        float strength = nightWeight*(.90+.18*wave)*(.86+.52*cinema);
        float greenBand = (altitude-104.)/14.;
        float redBand = (altitude-220.)/68.;
        #if HYBRID
        // Long, low-contrast gravity waves tied to the atmospheric tangent, not the viewport.
        float ripple=sin(dot(tangent,vec3(65.,-37.,42.))+wave*1.4);
        float crest=sin(dot(tangent,vec3(-105.,79.,31.))+.8*ripple);
        float motionless=limbArt*cinema;
        greenBand+=motionless*(.19*ripple+.08*crest);
        redBand+=motionless*(.28*wave-.18*ripple);
        strength*=1.+motionless*(-.22+.12*ripple+.07*crest);
        #endif
        float column = inversesqrt(1.+max(104.-altitude,0.)*.038)
                     * (1.-smoothstep(94.,119.,altitude));
        vec3 residual = mix(vec3(.036,.087,.077),vec3(.118,.070,.030),warmth);
        nightHaze = strength*(vec3(.010,.021,.043)+residual*.16);
        vec3 greenLight=vec3(.042,.142,.090), redLight=vec3(.074,.023,.032);
        #if HYBRID
        greenLight=mix(greenLight,vec3(.059,.123,.079),motionless*warmth);
        redLight*=1.-motionless*(.39+.13*wave);
        #endif
        glow += strength*(greenLight*exp(-greenBand*greenBand)
                +redLight*exp(-redBand*redBand)
                +residual*column*(1.-thin));
        glow += nightHaze*thin;
        #if EXTREME
        glow += strength*(vec3(.035,.108,.084)*exp(-abs(altitude-91.)*.108)
                +vec3(.027,.086,.186)*exp(-altitude*.052));
        #endif
      }
      // Blue twilight follows the local solar depression at the tangent point.
      float blueHour = smoothstep(-.25,-.13,h)*(1.-smoothstep(-.13,-.035,h));
      vec3 twilightBlue = vec3(.048,.110,.265)*blueHour;
      glow += twilightBlue*exp(-altitude/27.);
      vec3 rim = (vec3(.14,.23,.30)*limbDay+vec3(.52,.33,.14)*forwardGlow)
                 *exp(-.32*distancePx*distancePx);
      vec4 sky = vec4(0.);
      if (b >= 0. || distancePx < 1.) {
        float disk = 1.-smoothstep(1.-sunWidth,1.+sunWidth,glare);
        float floorLight = starMode < .5 ? .07 : (starMode < 1.5 ? .56 : .80);
        float stars = mix(1.,floorLight,adaptation)*(1.-nearSun*direct)*(1.-thin);
        sky = vec4(vec3(4.,3.8,3.3)*disk,1.-stars*(1.-disk));
        if(showPhoto){
          float skyExposure = (1.-.70*direct)*(1.-.70*sunsetWeight);
          skyExposure *= 1.-.58*exposure*smoothstep(.9,2.25,focal/(2.*center.y));
          sky.rgb += photographedSky(ray)*(1.-sky.a)*skyExposure;
          #if HYBRID
          sky.a = 1.-(1.-sky.a)*skyExposure;
          #else
          sky.a = 1.;
          #endif
        }
        if (lunar < 1.+moonWidth) {
          vec3 offset = (ray-moon.xyz)/moon.w;
          vec3 normal = normalize(offset-ray*sqrt(max(0.,1.-dot(offset,offset))));
          float phase = pow(max(0.,dot(normal,light)),.52);
          vec3 moonColor = vec3(.04,.055,.08)+vec3(.93,.91,.85)*phase;
          sky = mix(sky,vec4(moonColor,1.),1.-smoothstep(1.-moonWidth,1.+moonWidth,lunar));
        }
        sky.rgb += glow;
      }
      #if EXTREME
      // Composite the same premultiplied foreground on both sides of the limb.
      // A nearby tower intercepts the view before most of the tangent haze.
      float limbBlend=1.-smoothstep(.035,.195,incidence);
      vec4 distant=vec4(0.);
      if (vapor.a>0. && limbBlend>0.) {
        float airDepth=smoothstep(1060.,2630.,cloudRange);
        float contrast=1.-.81*airDepth;
        vec3 mist=vec3(.012,.025,.062)+vec3(.16,.46,.77)*limbDay+twilightBlue;
        mist=mix(mist,sunsetTint*(.54+nearSun*.63),sunsetWeight*.73);
        distant=vec4(vapor.rgb*contrast+mist*vapor.a*(1.-contrast)*.52,
                     vapor.a*(.52+.48*contrast));
        rim*=1.-distant.a*.84;
        sky=sky*(1.-distant.a)+distant;
      }
      #else
      if (vapor.a > 0.) {
        float limbOpacity = vapor.a*.36;
        sky.rgb = sky.rgb*(1.-limbOpacity)+vapor.rgb*.36;
        sky.a += (1.-sky.a)*limbOpacity;
      }
      #endif
      if (b >= 0. || distancePx <= -1.) {
        color = sky;
        color.rgb = compress(color.rgb+optics+(b < 0. ? rim : vec3(0.)),meter);
        #if HYBRID
        // Reserve highlight headroom for catalog stars over bright nebulae.
        color.a += (1.-color.a)*max(color.r,max(color.g,color.b));
        #endif
        return;
      }

      {
        vec3 n = eqd*normal;
        vec2 uv = vec2(.5+(atan(n.y,n.x)-angle)/6.283185307, .5-asin(clamp(n.z,-1.,1.))/3.14159265);
        float day = smoothstep(-.09,.07,elevation);
        float dark = 1.-smoothstep(-.11,.002,elevation);
        float dusk = exp(-abs(elevation+.025)*19.);
        float mapped = mapFootprint(uv,footprint);
        float lod = max(0.,log2(float(textureSize(earth,0).x)*mapped));
        vec3 east = normalize(vec3(-n.y,n.x,0.));
        vec3 north = cross(n,east);
        #if ULTRA
        // Differentiate the ray/sphere hit analytically, including across the date line.
        float range = (-b-incidence)/(6.2831853*focal);
        vec3 dx = eqd*(right+ray*dot(normal,right)/max(.02,incidence));
        vec3 dy = eqd*(up+ray*dot(normal,up)/max(.02,incidence));
        vec2 span = vec2(1./max(.001,length(n.xy)),-2.)*range*inversesqrt(1.+dot(p,p));
        vec2 gx = vec2(dot(dx,east),dot(dx,north))*span;
        vec2 gy = vec2(dot(dy,east),dot(dy,north))*span;
        #endif
        vec3 land = vec3(0.);
        #if !TERRAIN
        land = textureLod(earth,uv,lod+.48*float(ATLAS)).rgb;
        #endif
        #if TERRAIN
        // Coast is signed in texels, positive offshore. Depth is sqrt(m / 6500).
        #if ULTRA
        vec2 coast = textureGrad(shoreMap,uv,gx,gy).rg;
        #else
        float geoLod = max(0.,log2(float(textureSize(shoreMap,0).x)*mapped));
        vec2 coast = textureLod(shoreMap,uv,geoLod).rg;
        #endif
        float coastDistance = (255.*coast.r-128.)/31.;
        float shoreWidth = clamp(footprint*4096.*.64,.12,1.6);
        float water = smoothstep(-shoreWidth,shoreWidth,coastDistance);
        vec2 tilt = vec2(128./255.);
        if (water < 1.) {
          #if ULTRA
          land = textureGrad(earth,uv,gx,gy).rgb;
          tilt = textureGrad(slopeMap,uv,gx,gy).rg;
          #else
          land = textureLod(earth,uv,lod+.48*float(ATLAS)).rgb;
          tilt = textureLod(slopeMap,uv,geoLod).rg;
          #endif
        }
        float shelf = 1.-smoothstep(.035,.28,coast.g);
        vec3 sea = mix(vec3(.032,.115,.235),vec3(.008,.036,.105),smoothstep(.18,.93,coast.g));
        sea += vec3(.012,.16,.135)*shelf*(.58+.42*smoothstep(.0,2.,coastDistance));
        // A narrow strip of mixed coastal pixels can contain the old ocean color.
        float fringe = (1.-smoothstep(.0,1.2,abs(coastDistance)))*smoothstep(.025,.10,land.b-land.r);
        land = mix(land,vec3(.22,.25,.20),fringe);
        land = mix(land,sea,water);
        // Normal components are east/north in the local tangent plane, in EQD.
        vec2 gradient = (tilt*255.-128.)/720.;
        float strength = ULTRA == 1 ? 2.25 : 1.8;
        vec3 terrainNormal = normalize(n+strength*(east*gradient.x+north*gradient.y));
        float gain = (max(.0,dot(terrainNormal,eqd*sun.xyz))-max(.0,elevation))/(.15+max(.0,elevation));
        #if EXTREME
        // Trace relative height from the signed gradient field along a curved ground ray.
        vec3 solar=eqd*sun.xyz;
        vec2 azimuth=vec2(dot(east,solar),dot(north,solar));
        vec2 stepUV=azimuth*vec2(1./max(.12,length(n.xy)),-2.)/40030.;
        float ridge=0.,heightKm=0.,lastKm=0.;
        if(water<.99 && elevation>0. && elevation<.42)
        for(int i=1;i<=4;i++){
          float d=float(i*i)*2.;
          vec2 slope=(textureLod(slopeMap,uv+stepUV*(.5*(d+lastKm)),lod+.32*float(i)).rg*255.-128.)/720.;
          heightKm-=dot(slope,azimuth)*(d-lastKm);
          ridge=max(ridge,heightKm/d-d/12742.-elevation);
          lastKm=d;
        }
        gain=gain*1.24-.50*smoothstep(.0,.072,ridge);
        #endif
        float shading = clamp(gain,-.68,.82)*(1.-water)*smoothstep(-.04,.14,elevation);
        #else
        float water = smoothstep(.012,.07,land.b-max(land.r,land.g));
        float shading = 0.;
        #endif
        #if ULTRA || ATLAS
        // Integer tiling keeps the detail fixed to the rotating Earth.
        vec2 tile = uv*vec2(64.,32.);
        float level = log2(max(1.,footprint*16384./clamp(2.*length(n.xy),.002,1.)));
        #if ULTRA
        if (water < 1.) {
          float detail = textureLod(grain,tile,level).g-.5;
          float fine = textureLod(grain,tile*3.+.37,level+1.585).g-.5;
          float broad = textureLod(grain,tile*.25,max(0.,level-2.)).g-.5;
          land *= 1.+(.8*detail+.52*fine+.42*broad)*.17*(1.-water);
        }
        #else
        vec2 detail = textureLod(grain,tile,level).rg-.5;
        // Soft cartographic shading, with a narrow turquoise shelf at the coastline.
        float relief = dot(land,vec3(.28,.58,.14));
        vec3 terrain = mix(vec3(.06,.19,.22),vec3(.63,.66,.54),smoothstep(.06,.68,relief));
        vec3 ocean = mix(vec3(.015,.055,.14),vec3(.025,.32,.40),smoothstep(.04,.36,land.b));
        land = mix(terrain,ocean,water)+vec3(.02,.105,.11)*4.*water*(1.-water);
        // Feather tonal bands and the five-degree graticule as they approach the limb.
        float band = abs(fract(relief*7.+.5)-.5);
        land += vec3(.08,.085,.055)*(1.-smoothstep(.015,.14,band))*(1.-water);
        land *= 1.+.13*detail.y;
        vec2 grid = abs(fract(uv*vec2(72.,36.)+.5)-.5);
        float width = clamp(footprint*72.,.002,.06);
        float line = (1.-smoothstep(.0,width*1.35,min(grid.x,grid.y)))*(1.-smoothstep(.012,.06,width));
        land += vec3(.075,.125,.14)*line;
        #endif
        #endif
        float high = smoothstep(.0,.43,elevation);
        vec3 lit = (land*vec3(.86,.97,1.)+vec3(.012,.057,.105))*(1.-mix(.72,.89,cinema)*shadow);
        lit *= 1.+shading*vec3(1.,.94,.82);
        lit *= mix(vec3(.62,.49,.45),vec3(1.),high);
        float grazing = 1.-smoothstep(.12,.46,elevation);
        lit += cinema*vec3(.022,.048,.079)*grazing*(1.-.63*shadow);
        #if EXTREME
        // A single surface drives both the direct and the sky reflection.
        vec3 oceanNormal=normal;
        float roughness=.5, facet=0., fleck=0.;
        if(water>.002 && max(day,sunsetWeight)>.002 && vapor.a<.998) {
          float kmPerPixel=6371.*range*6.2831853*inversesqrt(1.+dot(p,p));
          vec3 px=fixedPoint(right+ray*dot(normal,right)/max(.02,incidence))*kmPerPixel;
          vec3 py=fixedPoint(up+ray*dot(normal,up)/max(.02,incidence))*kmPerPixel;
          vec3 base=fixedPoint(normal);
          vec3 slope=oceanSlope(base,px,py);
          vec2 windScale=vec2(7.,4.);
          vec2 windBand=textureGrad(grain,uv*windScale,gx*windScale,gy*windScale).rg-.5;
          // Independent, footprint-filtered slope patches break up coherent swells.
          vec2 patchScale=vec2(28.,19.);
          vec2 patches=textureGrad(grain,uv*patchScale,1.22*gx*patchScale,1.22*gy*patchScale).rg-.5;
          mat2 capScale=mat2(92.,-32.,17.,47.);
          // Resolve the narrow axis separately on the elongated ocean footprint.
          vec2 uvCap=capScale*uv;
          vec2 cx=capScale*gx, cy=capScale*gy;
          vec4 bands=.5*(textureGrad(grain,uvCap-.27*cy,1.04*cx,.82*cy)
                        +textureGrad(grain,uvCap+.27*cy,1.04*cx,.82*cy));
          vec2 cap=bands.rg-.5;
          float wind=clamp(.48+.74*windBand.x+.22*weather.x+.26*patches.y,.09,.94);
          roughness=clamp(wind+cap.x*.19,.08,.97);
          vec2 axis=normalize(vec2(1.,windBand.y*2.3+n.z*.46));
          vec3 e=normalize(vec3(-base.y,base.x,0.));
          vec2 tiltSea=vec2(dot(slope,e),dot(slope,cross(base,e)));
          tiltSea=(tiltSea+(.021*patches+.007*cap)*polarDetail)*(.64+.84*wind);
          vec3 deltaN=transpose(eqd)*(east*tiltSea.x+north*tiltSea.y);
          oceanNormal=normalize(normal-deltaN*smoothstep(.012,.10,incidence));
          facet=dot(tiltSea,axis)*9.+(.22*cap.y+.48*patches.y)*polarDetail;
          // Temper magnified flecks as orbital travel approaches a pixel per frame.
          fleck=(bands.b+bands.a-.25)*polarDetail*smoothstep(.08,.48,kmPerPixel);
          if(elevation>0.) {
            vec3 halfRay=eqd*(sun.xyz-ray);
            vec2 slopes=vec2(dot(halfRay,east),dot(halfRay,north))/max(.025,elevation+incidence);
            float glint=seaGlint(slopes+tiltSea,axis,roughness,kmPerPixel);
            float fresnel=.021+.979*pow(1.-clamp(dot(-ray,oceanNormal),0.,1.),5.);
            vec3 tint=mix(vec3(1.,.52,.18),vec3(1.,.96,.89),smoothstep(.03,.42,elevation));
            vec3 ambient=vec3(.12,.29,.49)*fresnel*(.58+.49*wind);
            lit+=water*smoothstep(0.,.075,elevation)*(1.-shadow)*
                 (ambient+tint*glint*visible*(.45+2.35*fresnel)*(1.+.24*cinema));
          }
        }
        #else
        if (water > 0. && elevation > 0.) {
          // Earth-fixed wind cells and fine streaks. Integer longitude periods close the seam.
          vec2 weather = vec2(.0,.0);
          float streak = 0.;
          #if ULTRA || ATLAS
          weather = textureLod(grain,uv*vec2(2.,1.),max(.45,level-5.)).rg-.5;
          #if ULTRA
          vec2 band = vec2(uv.x*28.+uv.y*6.,uv.y*37.+weather.x*.008);
          vec2 ripples = textureLod(grain,band,max(0.,level-.5)).rg-.5;
          streak = ripples.x*.67+.78*(textureLod(grain,tile*2.,level+1.).g-.5);
          #endif
          #endif
          float wind = clamp(.5+weather.x*1.5+streak*.46,.04,1.);
          vec2 axis = normalize(vec2(1.,weather.y*2.6+n.z*.48));
          float variance = .008+.046*wind;
          // Distribution of unresolved wave slopes along and across the wind.
          vec3 halfRay = eqd*(sun.xyz-ray);
          vec2 slopes = vec2(dot(halfRay,east),dot(halfRay,north))/max(.025,elevation+incidence);
          float alongWind = dot(slopes,axis);
          float spread = max(0.,1.38*dot(slopes,slopes)-.59*alongWind*alongWind);
          float fresnel = .021+.979*pow(max(0.,1.-incidence),5.);
          float glint = exp2(-1.443*spread/variance)*(.026/variance);
          glint *= max(.15,1.+streak*1.19);
          vec3 tint = mix(vec3(1.,.52,.18),vec3(1.,.96,.89),smoothstep(.03,.42,elevation));
          vec3 skyLight = vec3(.12,.29,.49)*fresnel*(.58+.49*wind);
          lit += water*smoothstep(0.,.075,elevation)*(1.-shadow)*
                 (skyLight+tint*glint*(.45+2.35*fresnel)*(1.+.24*cinema));
        }
        #endif
        vec3 city = vec3(0.);
        if (dark > 0.) {
          // Separate settlement radiance from the wider, warm scattering footprint.
          float lightLod = max(0.,log2(float(textureSize(lights,0).x)*mapped));
          #if ULTRA
          // Widen the footprint during rapid transfers without smearing a normal orbit.
          float filterScale = 1.32+lightMotion*2.6;
          float signal = textureGrad(lights,uv,gx*filterScale,gy*filterScale).r;
          #else
          float signal = textureLod(lights,uv,lightLod+lightMotion*.55).r;
          #endif
          float halo = textureLod(lights,uv,lightLod+1.65).r;
          float broad = textureLod(lights,uv,lightLod+3.4).r;
          // Reject the JPEG floor before lifting faint towns.
          float flux = max(0.,signal-.034);
          float intensity = flux*(3.8+2.5*cinema)/(1.+6.*flux);
          float core = smoothstep(.45,1.,signal);
          float points = 1.;
          #if ULTRA
          // Filter sparse emitters before sampling. Mean density is 1/8 at every mip.
          // Integer repeats join at the date line. Keep unresolved towns continuous.
          float cellLod = log2(footprint*16384.*pixelScale)+lightMotion;
          float clusters = textureLod(grain,tile,max(0.,cellLod+.45)).b;
          float lamps = textureLod(grain,tile*2.+.31,max(0.,cellLod+1.52)).a;
          float contrast = (1.-smoothstep(-.7,1.15,cellLod))*(.52+.48*cinema);
          points += contrast*(2.1*(clusters-.125)+3.1*(lamps-.125));
          #endif
          vec3 goldLight = mix(vec3(1.,.43,.115),vec3(1.,.77,.34),smoothstep(.03,.68,signal));
          vec3 lamp = mix(goldLight,vec3(1.,.92,.71),core*.68);
          #if EXTREME
          intensity*=1.+.55*clamp(signal-halo,-.45,.65);
          lamp=mix(lamp,vec3(1.,.60,.22),.26*(1.-core));
          #endif
          city = lamp*(intensity+.48*core)*points;
          city += vec3(1.,.49,.14)*(.26*max(0.,halo-.035)+.25*max(0.,broad-.045));
        }
        vec3 nightSide = vec3(.008,.019,.048)+land*vec3(.043,.066,.103);
        float moonlight = max(0.,dot(normal,moon.xyz))*max(0.,-dot(light,moon.xyz));
        nightSide += vec3(.025,.039,.062)*moonlight*(.5+water*pow(max(0.,dot(reflect(-moon.xyz,normal),-ray)),90.));
        vec3 surfaceColor = mix(nightSide,lit,day);
        #if EXTREME
        // Trace the rough reflection into a low deck and high towers. Separate
        // the ambient sky from the direct glint, which requires solar visibility.
        if(water>.002 && max(day,sunsetWeight)>.002 && vapor.a<.998) {
          vec3 reflected=reflect(ray,oceanNormal);
          float outgoing=max(.0,dot(reflected,normal));
          vec3 base=fixedPoint(normal), dir=fixedPoint(reflected);
          vec2 deck=vec2(2.1,9.5)/6371.;
          vec2 delta=deck*(2.+deck);
          vec2 reach=delta/(sqrt(outgoing*outgoing+delta)+outgoing);
          vec2 lower=coordinates(normalize(base+dir*reach.x));
          vec2 upper=coordinates(normalize(base+dir*reach.y));
          float blur=max(.72,lod+.43+roughness*.66);
          float lowCover=textureLod(cloudMap,lower,blur).r;
          float highCover=textureLod(cloudMap,upper,blur+.60).r;
          float cover=1.-(1.-smoothstep(.05,.74,lowCover))*(1.-smoothstep(.30,.87,highCover));
          cover=mix(cover,1.,.32*shadow);
          // Keep the solar plane anchored to the globe, not the screen.
          vec3 across=cross(normal,sun.xyz);
          float crossTrack=dot(reflected,across)*inversesqrt(max(.01,dot(across,across)));
          float width=(.020+.192*incidence)*(.79+.57*roughness);
          float track=exp(-crossTrack*crossTrack/(width*width));
          float fresnel=pow(1.-clamp(dot(-ray,oceanNormal),0.,1.),4.);
          // Thin gaps retain shimmer while a thick overcast breaks the reflection.
          float skyView=(1.-cover*.96)*(1.-.57*weather.x);
          skyView*=1.-.65*smoothstep(.16,.78,vapor.a);
          float sparkle=clamp(.89+.62*facet+.64*facet*facet+.37*fleck,.50,1.90);
          float reflectedSky=sunsetWeight*water*fresnel*skyView*cinema;
          float solarCos=dot(reflected,sun.xyz);
          vec3 skyColor=atmosphere(true,6.+12.*incidence,0.,h,solarCos).rgb;
          vec3 reflectedCloud=mix(vec3(.045,.085,.15),vec3(.27,.35,.46),highCover)*(1.-.64*shadow);
          vec3 environment=mix(vec3(.035,.12,.24)+skyColor*.30,reflectedCloud,cover);
          float fill=smoothstep(-.34,-.07,elevation);
          surfaceColor+=water*fresnel*environment*(.34*day+.12*sunsetWeight*fill);
          vec3 goldSky=mix(vec3(1.,.66,.15),duskTint(weather),.26);
          vec3 returnLight=mix(skyColor,goldSky*max(skyColor.r,.16),.87);
          float skirt=exp(-.17*crossTrack*crossTrack/(width*width));
          surfaceColor+=(goldSky+returnLight*1.34)*reflectedSky*(track+.22*skirt)*
                        (.14+1.05*sparkle)*fill;
          surfaceColor+=sunlightAt(0.,elevation)*reflectedSky*track*visible*2.1*sparkle*(1.-shadow)*smoothstep(.0,.04,elevation);
        }
        #endif
        surfaceColor += city*dark;
        #if EXTREME
        vec3 ground=surfaceColor;
        surfaceColor=surfaceColor*(1.-vapor.a)+vapor.rgb;
        #else
        surfaceColor = surfaceColor*(1.-vapor.a)+vapor.rgb+city*dark*vapor.a*.22;
        #endif
        surfaceColor += dusk*vec3(.025,.031,.056);
        float haze = exp(-((ATLAS == 1 ? 4.6 : 6.2)-.85*cinema*day)*incidence);
        vec3 air = vec3(.012,.025,.062)+vec3(.16,.46,.77)*limbDay;
        // Sample the near side of a 6 km aerosol shell, before the ray hits Earth.
        // A sunward ray clears the sphere when its radial component exceeds -shellDip.
        const float shellDip = .04341; // sqrt((1 + 6 / 6371)^2 - 1)
        float path = sqrt(incidence*incidence+shellDip*shellDip)-incidence;
        float sunHeight = elevation-path*dot(ray,sun.xyz);
        // Feather the shadow across the aerosol column and limit the glow to grazing rays.
        float sunlitAir = smoothstep(-shellDip-.018,-shellDip+.018,sunHeight);
        float grazingAir = 1.-smoothstep(.015,.15,incidence);
        air += vec3(.68,.38,.12)*forwardGlow*sunlitAir*grazingAir+nightHaze*.45+twilightBlue*.75;
        #if EXTREME
        // Sample the sunward cloud column from the aerosol shell for crepuscular shadows.
        if(sunsetWeight>.003 && sunlitAir>.001 && grazingAir>.001) {
          vec3 samplePos=normal-path*ray;
          float optical=sunThrough(fixedPoint(samplePos),fixedPoint(sun.xyz),6.,max(lod,2.),2.);
          air+=sunsetTint*sunsetWeight*sunlitAir*grazingAir*(.22+.90*optical);
        }
        // The cloud layer is closer than the ground. Do not apply the entire
        // ground column a second time over opaque cloud tops.
        float depthWeight=1.-.67*vapor.a;
        float veil=haze*(.67-.46*cinema*vapor.a*sunsetWeight);
        float attenuation=(1.-pathLight.a)*depthWeight;
        surfaceColor=mix(surfaceColor*(1.-.37*attenuation),air,veil);
        surfaceColor+=pathLight.rgb*depthWeight*(.18+.58*sunsetWeight);
        if (distant.a>0.) {
          vec3 background=mix((ground+dusk*vec3(.025,.031,.056))*(1.-.37*(1.-pathLight.a)),air,haze*.67);
          background+=pathLight.rgb*(.18+.58*sunsetWeight);
          surfaceColor=mix(surfaceColor,background*(1.-distant.a)+distant.rgb,limbBlend);
        }
        #else
        surfaceColor = mix(surfaceColor,air,haze*.90);
        #endif
        surfaceColor *= .51 + .49*smoothstep(0.,.42,gl_FragCoord.y/(center.y*2.));
        color = mix(sky,vec4(surfaceColor,1.),smoothstep(-1.,1.,distancePx));
        color.rgb = compress(color.rgb+rim+optics,meter);
      }
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!);
  const loc = (name: string) => gl.getUniformLocation(program, name);
  const u = Object.fromEntries('forward right up eye light sun moon center focal angle eqd cinema film soft gainEV flare ghostGain starMode lightMotion'.split(' ').map(k=>[k,loc(k)]));
  gl.useProgram(program);
  const aniso = detailed && gl.getExtension('EXT_texture_filter_anisotropic');
  const names = ['earth','lights','cloudMap','shoreMap','slopeMap'];
  if (quality !== 'balanced') names.push('grain');
  const textures = names.map((name,index) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0+index);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    if (aniso && (index === 0 || index === 1 || index === 3 || index === 4)) {
      gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(index === 1 ? 4 : 8,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }
    if (name === 'grain') {
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
      let seed = 73;
      const stride = detailed ? 4 : 2;
      const noise = new Uint8Array(256*256*stride);
      for (let i=0;i<noise.length;i+=stride) {
        for (let j=0;j<2;j++) {
          seed = (Math.imul(1664525,seed)+1013904223) >>> 0;
          noise[i+j] = seed >>> 24;
          if (stride === 4) noise[i+j+2] = noise[i+j] >= 224 ? 255 : 0;
        }
      }
      gl.texImage2D(gl.TEXTURE_2D,0,stride === 4 ? gl.RGBA8 : gl.RG8,256,256,0,
        stride === 4 ? gl.RGBA : gl.RG,gl.UNSIGNED_BYTE,noise);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.uniform1i(loc(name),index);
    return texture;
  });
  function upload(slot: number, source: HTMLImageElement, mono: boolean) {
    gl.activeTexture(gl.TEXTURE0+slot);
    const data = slot === 3 || slot === 4;
    const limit = Math.min(data && quality === 'atlas' ? 2048 : textureLimit,gl.getParameter(gl.MAX_TEXTURE_SIZE));
    if (!source.naturalWidth) {
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,1,1,0,gl.RED,gl.UNSIGNED_BYTE,new Uint8Array(1));
    } else {
      let pixels: TexImageSource = source;
      if (source.naturalWidth > limit) {
        const scaled = document.createElement('canvas');
        scaled.width = limit;
        scaled.height = limit/2;
        scaled.getContext('2d')!.drawImage(source,0,0,limit,limit/2);
        pixels = scaled;
      }
      gl.texImage2D(gl.TEXTURE_2D,0,data ? gl.RG8 : mono ? gl.R8 : gl.RGBA,data ? gl.RG : mono ? gl.RED : gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  if (extreme) {
    const texture=gl.createTexture();
    gl.activeTexture(gl.TEXTURE0+textures.length);
    gl.bindTexture(gl.TEXTURE_3D,texture);
    const data=new Uint8Array(64**3);
    let seed=145;
    for(let i=0;i<data.length;i++){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      data[i]=seed>>>24;
    }
    gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,64,64,64,0,gl.RED,gl.UNSIGNED_BYTE,data);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_3D);
    gl.uniform1i(loc('cells'),textures.length);
    textures.push(texture);
    gl.uniform1i(loc('solarLut'),textures.length);
    textures.push(solarTable(gl,textures.length));
    gl.uniform1i(loc('skyLut'),textures.length);
    textures.push(atmosphereTable(gl,textures.length));
  }
  const pupil = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0+textures.length);
  gl.bindTexture(gl.TEXTURE_2D,pupil);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  const radiance = Uint8Array.from(atob(aperture),c=>c.charCodeAt(0));
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB8,96,192,0,gl.RGB,gl.UNSIGNED_BYTE,radiance);
  gl.uniform1i(loc('apertureMap'),textures.length);
  textures.push(pupil);
  let peaks:Float32Array|undefined;
  // Keep the planet program and its texture bindings across sightseeing changes.
  let photographic=false, uploaded=false;
  const showPhoto=loc('showPhoto');
  function setSky(panorama?:HTMLImageElement) {
    gl.useProgram(program);
    photographic=!!panorama;
    gl.uniform1i(showPhoto,Number(photographic));
    if(!panorama || uploaded)return;
    const sky = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0+textures.length);
    gl.bindTexture(gl.TEXTURE_2D,sky);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    // Only request the photo on lighter presets during a Milky Way visit.
    const width=Math.min(panorama.naturalWidth,gl.getParameter(gl.MAX_TEXTURE_SIZE),
      quality==='atlas'?2048:quality==='balanced'?4096:textureLimit);
    let plate:TexImageSource=panorama;
    if(hybrid || width<panorama.naturalWidth){
      const reduced=document.createElement('canvas');
      reduced.width=width; reduced.height=width/2;
      const ctx=reduced.getContext('2d',{willReadFrequently:!hybrid})!;
      ctx.drawImage(panorama,0,0,width,width/2);
      if(hybrid){
        // Replace only matched cores with their local sky before generating mipmaps.
        peaks=resolvePeaks(ctx);
        ctx.scale(width/6000,width/6000);
        for(const [,x,y,r,g,b] of matches){
          const fade=ctx.createRadialGradient(x,y,1.7,x,y,4.4);
          fade.addColorStop(0,`rgb(${r},${g},${b})`);
          fade.addColorStop(1,`rgba(${r},${g},${b},0)`);
          ctx.fillStyle=fade;
          ctx.fillRect(x-5,y-5,10,10);
        }
      }
      plate=reduced;
    }
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,plate);
    maskPlanets(gl,panorama,width);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(loc('skyPhoto'),textures.length);
    textures.push(sky);
    uploaded=true;
    if(hybrid && detailMap){
      const band=gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0+textures.length);
      gl.bindTexture(gl.TEXTURE_2D,band);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,gl.RED,gl.UNSIGNED_BYTE,detailMap);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(loc('skyDetail'),textures.length);
      textures.push(band);
    }
    gl.activeTexture(gl.TEXTURE0);
  }
  setSky(panorama);
  upload(0,image,false);
  upload(1,night,true);
  upload(2,clouds,true);
  upload(3,shore,false);
  upload(4,slopes,false);
  gl.activeTexture(gl.TEXTURE0);
  const calculate = ephemeris();
  let previous: OrbitFrame | undefined;
  let motion = 0;
  return {
    get photographic(){return photographic;}, setSky, hybrid, peaks,
    draw(frame: OrbitFrame, photo: Photography, style: ReturnType<typeof look>) {
      const state = calculate(frame);
      gl.useProgram(program);
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      // Orbital travel is about 0.26 km per frame at 30 Hz. Ignore cuts and pauses.
      if (previous && Math.abs(frame.utcMs-previous.utcMs)<1000) {
        const a = previous.positionKm, b = frame.positionKm;
        const step = Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
        const target = Math.min(2,Math.max(0,(step-.4)*1.8));
        motion += (target-motion)*.35;
      } else motion = 0;
      previous = frame;
      gl.uniform1f(u.lightMotion,motion);
      gl.uniform1f(u.cinema,photo === 'cinematic' ? 1 : 0);
      gl.uniform1f(u.film,style.film);
      gl.uniform1f(u.soft,style.soft);
      gl.uniform1f(u.gainEV,style.exposure);
      gl.uniform1f(u.flare,style.glare);
      // Apparent solar elevation above the orbital limb, in degrees.
      const [x,y,z] = frame.positionKm, [sx,sy,sz] = state.sun;
      const distance = Math.hypot(x,y,z);
      const elevation = Math.asin(Math.max(-1,Math.min(1,(x*sx+y*sy+z*sz)/distance))) +
        Math.acos(frame.earthRadiusKm/distance);
      const delta = (elevation*180/Math.PI-1)/2.85;
      const transmission = .17+.83/(1+delta*delta);
      gl.uniform1f(u.ghostGain,([0,.065,.26,.46][style.ghosts] ?? 0)*transmission);
      gl.uniform1f(u.starMode,style.stars);
      gl.uniform3f(u.forward,...frame.forward);
      gl.uniform3f(u.right,...frame.right);
      gl.uniform3f(u.up,...frame.up);
      gl.uniform3fv(u.eye,frame.positionKm.map(x=>x/frame.earthRadiusKm));
      gl.uniform3fv(u.light,state.light);
      gl.uniform4f(u.sun,...state.sun);
      gl.uniform4f(u.moon,...state.moon);
      gl.uniform2f(u.center,frame.width/2,frame.height/2);
      gl.uniform1f(u.focal,frame.focalPx);
      gl.uniform1f(u.angle,state.angle);
      gl.uniformMatrix3fv(u.eqd,false,state.rotation);
      gl.drawArrays(gl.TRIANGLES,0,3);
    },
    dispose() { textures.forEach(texture=>gl.deleteTexture(texture)); gl.deleteProgram(program); }
  };
}


