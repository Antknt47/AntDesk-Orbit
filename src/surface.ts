import { cloudShader } from './clouds';
import type { look, Photography, Quality } from './quality';
import { ephemeris } from './ephemeris';
import type { OrbitFrame } from './orbit';

export function surface(gl: WebGL2RenderingContext, image: HTMLImageElement, night: HTMLImageElement, clouds: HTMLImageElement, shore: HTMLImageElement, slopes: HTMLImageElement, quality: Quality, textureLimit: number) {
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
    #define TERRAIN ${shore.naturalWidth && slopes.naturalWidth ? 1 : 0}
    #define ATLAS ${quality === 'atlas' ? 1 : 0}
    #define ULTRA ${quality === 'ultra' ? 1 : 0}
    uniform vec3 forward, right, up, eye, light;
    uniform vec4 sun, moon;
    uniform vec2 center;
    uniform float focal, angle, cinema;
    uniform float film, soft, gainEV, flare, starMode, lightMotion;
    uniform mat3 eqd;
    uniform sampler2D earth, lights, cloudMap, grain, shoreMap, slopeMap;
    out vec4 color;

    ${cloudShader}
    float ghost(vec2 q, float radius) {
      float r = length(q)/radius;
      return (1.-smoothstep(.55,1.2,r))*(.35+.65*smoothstep(.3,.85,r));
    }

    // Soft shoulder for additive highlights in the display-referred texture pass.
    vec3 compress(vec3 c) {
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
      // Only a few pixels of high cloud extend above the solid limb.
      vec4 vapor = vec4(0.);
      if (b < 0. && det > -.005-edge) {
        // Share one latitude estimate across this ray shell and shadow taps.
        vec2 polar = (eqd*(eye-ray*(b+incidence))).xy;
        float latitudeSpan = length(polar);
        pixelScale = 1./clamp(3.2*latitudeSpan,.32,1.);
        polarDetail = smoothstep(.006,.15,latitudeSpan);
        vapor = cloudLayers(ray,b,det,edge);
      }
      vec3 normal = normalize(eye - ray*(b + incidence));
      float elevation = dot(normal,sun.xyz);
      float footprint = max(1.e-8,(-b-incidence)/(6.2831853*focal*max(.02,incidence)));
      float shadow = 0.;
      if (b < 0. && distancePx > -1. && elevation > 0.) {
        shadow = (1.-transmission(normal,-1,footprint))*smoothstep(0.,.012,elevation);
      }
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
        float ghosts = ghost((p-axis*.68)*zoom,.014)+ghost((p-axis*.41)*zoom,.006)
                      +ghost((p+axis*.38)*zoom,.024)+ghost((p+axis*.85)*zoom,.011);
        optics += vec3(.095,.115,.12)*ghosts*smoothstep(.05,.28,length(axis));
        optics *= direct*(.48+.52*smoothstep(-.14,.0,d.y));
        optics += cinema*direct*vec3(.42,.20,.035)*low*exp(-radius*4.8);
        optics *= flare*(1.-.44*film-.22*soft);
      }
      // Approximate tangent columns for molecular and aerosol scattering.
      float thin = exp(-altitude/14.);
      float dense = exp(-altitude/5.);
      float forwardGlow = twilight*(.08+1.45*nearSun*nearSun);
      vec3 rayleigh = vec3(.075,.43,.92)*limbDay;
      vec3 mie = vec3(1.,.52,.16)*forwardGlow;
      vec3 glow = rayleigh*thin + (mie+vec3(.46,.48,.42)*limbDay)*dense;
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
        float column = inversesqrt(1.+max(104.-altitude,0.)*.038)
                     * (1.-smoothstep(94.,119.,altitude));
        vec3 residual = mix(vec3(.036,.087,.077),vec3(.118,.070,.030),warmth);
        nightHaze = strength*(vec3(.010,.021,.043)+residual*.16);
        glow += strength*(vec3(.042,.142,.090)*exp(-greenBand*greenBand)
                +vec3(.074,.023,.032)*exp(-redBand*redBand)
                +residual*column*(1.-thin));
        glow += nightHaze*thin;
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
        if (lunar < 1.+moonWidth) {
          vec3 offset = (ray-moon.xyz)/moon.w;
          vec3 normal = normalize(offset-ray*sqrt(max(0.,1.-dot(offset,offset))));
          float phase = pow(max(0.,dot(normal,light)),.52);
          vec3 moonColor = vec3(.04,.055,.08)+vec3(.93,.91,.85)*phase;
          sky = mix(sky,vec4(moonColor,1.),1.-smoothstep(1.-moonWidth,1.+moonWidth,lunar));
        }
        sky.rgb += glow;
      }
      if (vapor.a > 0.) {
        float limbOpacity = vapor.a*.36;
        sky.rgb = sky.rgb*(1.-limbOpacity)+vapor.rgb*.36;
        sky.a += (1.-sky.a)*limbOpacity;
      }
      if (b >= 0. || distancePx <= -1.) {
        color = sky;
        color.rgb = compress(color.rgb+optics+(b < 0. ? rim : vec3(0.)));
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
          city = lamp*(intensity+.48*core)*points;
          city += vec3(1.,.49,.14)*(.26*max(0.,halo-.035)+.25*max(0.,broad-.045));
        }
        vec3 nightSide = vec3(.008,.019,.048)+land*vec3(.043,.066,.103);
        float moonlight = max(0.,dot(normal,moon.xyz))*max(0.,-dot(light,moon.xyz));
        nightSide += vec3(.025,.039,.062)*moonlight*(.5+water*pow(max(0.,dot(reflect(-moon.xyz,normal),-ray)),90.));
        vec3 surfaceColor = mix(nightSide,lit,day);
        surfaceColor += city*dark;
        surfaceColor = surfaceColor*(1.-vapor.a)+vapor.rgb+city*dark*vapor.a*.22;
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
        surfaceColor = mix(surfaceColor,air,haze*.90);
        surfaceColor *= .51 + .49*smoothstep(0.,.42,gl_FragCoord.y/(center.y*2.));
        color = mix(sky,vec4(surfaceColor,1.),smoothstep(-1.,1.,distancePx));
        color.rgb = compress(color.rgb+rim+optics);
      }
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!);
  const loc = (name: string) => gl.getUniformLocation(program, name);
  const u = Object.fromEntries('forward right up eye light sun moon center focal angle eqd cinema film soft gainEV flare starMode lightMotion'.split(' ').map(k=>[k,loc(k)]));
  gl.useProgram(program);
  const aniso = quality === 'ultra' && gl.getExtension('EXT_texture_filter_anisotropic');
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
      const stride = quality === 'ultra' ? 4 : 2;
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


