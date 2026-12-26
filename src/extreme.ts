// All distances in the volume integrator are kilometres. The volume rotates with Earth.
export const extremeShader = `
#if EXTREME
uniform highp sampler3D cells;
uniform sampler2D solarLut;
uniform highp sampler3D skyLut;

// Separate ground and sky texels at the tangent to prevent cross-limb filtering.
vec4 atmosphere(bool sky,float height,float inc,float mu,float cosine) {
  float x=sky ? 48.+47.*sqrt(clamp(height/96.,0.,1.)) : 47.*(1.-sqrt(clamp(inc,0.,1.)));
  float y=47.*clamp((mu+.25)/.65,0.,1.);
  float z=11.*sqrt(clamp(.5-.5*cosine,0.,1.));
  vec4 s=textureLod(skyLut,(vec3(x,y,z)+.5)/vec3(96.,48.,12.),0.);
  return vec4(s.rgb*s.rgb*4.,s.a);
}
vec3 sunlightAt(float h,float mu) {
  vec2 uv=clamp(vec2((mu+.2)/.6,h/96.),0.,1.);
  return textureLod(solarLut,(uv*vec2(127.,63.)+.5)/vec2(128.,64.),0.).rgb;
}
vec3 fixedPoint(vec3 v) {
  vec3 q=eqd*v;
  float c=cos(angle),s=sin(angle);
  return vec3(c*q.x+s*q.y,c*q.y-s*q.x,q.z);
}
vec2 coordinates(vec3 v) {
  return vec2(.5+atan(v.y,v.x)/6.2831853,.5-asin(clamp(v.z,-1.,1.))/3.14159265);
}

// Infer a low deck and rising towers from global coverage. The third coordinate
// is continuous across the date line, including on slanted shadow rays.
float volume(vec3 p,float height,float lod,float noiseLod,out vec2 uv,out vec3 column) {
  column=vec3(0.);
  vec3 n=p/(1.+height/6371.);
  uv=coordinates(n);
  // Fade erosion before the projected footprint exceeds a cloud cell.
  float resolved=1.-smoothstep(-1.04,.23,noiseLod);
  float base=textureLod(cloudMap,uv,max(.48*(1.-resolved),lod)).r;
  if(base<=.018) return 0.;
  float regional=textureLod(cloudMap,uv,max(3.5,lod)).r;
  column.x=regional;
  vec3 q=p*(6371./256.);
  // Rotate the noise lattice away from latitude parallels.
  q=mat3(.36,.48,-.8,-.8,.60,0.,.48,.64,.60)*q;
  // Hermite interpolation rounds voxel peaks without extra density taps.
  vec3 f=fract(q*64.-.5);
  vec3 rounded=q+(f*f*(3.-2.*f)-f)*(1.-smoothstep(0.,1.,noiseLod))/64.;
  // A sloped cloud roof can traverse multiple samples per pixel. Filter the
  // height field more strongly than the density inside a broken deck.
  float roof=smoothstep(.16,.65,base)*smoothstep(2.,6.,height);
  float shape=textureLod(cells,rounded,max(.32*roof,noiseLod+.12)).r-.5;
  // Limit the smallest octave even when a long lens magnifies a sparse deck.
  float detail=textureLod(cells,q*2.48,max(.62+.38*roof,noiseLod+1.76)).r-.5;
  float v=shape*.73+detail*.32;
  // Keep larger, Earth-fixed billows once the fine octaves are subpixel.
  if(noiseLod>.30) {
    float bank=textureLod(cells,q*.23,max(0.,noiseLod-1.95)).r-.5;
    v+=bank*.46*smoothstep(.30,1.65,noiseLod);
  }
  // Let a wider cloud footprint drive height, leaving fine detail in density.
  float tower=smoothstep(.20,.79,.49*base+.51*regional+.15*v);
  float z=height/(1.+.32*cinema);
  // Use the same world-space lobes for the silhouette and the sun-facing density.
  float edgeBand=1.-smoothstep(.12,.62,base);
  float relief=resolved*(.39*shape+(.38+.27*edgeBand)*detail);
  float top=2.65+8.7*tower+1.72*v+(1.16-.85*roof)*relief;
  column.z=relief;
  column.y=max(0.,top-z)*base;
  float profile=smoothstep(.15,1.15,z)*(1.-smoothstep(top-1.82-.68*roof,top+.88+.38*roof,z));
  float low=1.-smoothstep(2.8,5.4,z);
  float body=max(low,.25+.75*tower);
  profile*=smoothstep(.018,.065,base)*(1.-smoothstep(14.2,15.5,height));
  float density=(base-.018)*(.96+v)+.28*v;
  density+=edgeBand*(relief*.31+resolved*(base-.145)*.39);
  return profile*body*clamp(density,0.,1.);
}

// Positive roots on concentric shells give the actual light path length,
// even at the terminator. Integrate the same density as on the camera ray.
float sunThrough(vec3 p,vec3 sunDir,float h,float lod,float detail) {
  float b=dot(p,sunDir)*6371.;
  float left=15.5-h;
  float tau=0.;
  // At grazing incidence, sample the near cloud wall before the long tail.
  float exitKm=sqrt(max(0.,b*b+left*(12742.+2.*h+left)))-b;
  float last=0.;
  for(int j=1;j<=4;j++) {
    float f=float(j)*.25;
    float t=exitKm*f*f*mix(f,1.,smoothstep(0.,.18,b/6371.));
    float m=.5*(last+t);
    float z=h+m*(b+.5*m)/6371.;
    vec2 uv;
    float span=log2(max(1.,(t-last)*.24));
    vec3 unused;
    float rho=volume(p+sunDir*(m/6371.),z,max(lod+.42,span),max(max(0.,detail)+.4,span),uv,unused);
    tau+=rho*min(t-last,8.);
    if(tau>7.)break;
    last=t;
  }
  return exp(-.72*tau);
}

// Use the same broad, Earth-fixed weather field for the atmosphere and clouds.
// X is regional overcast, Y is broken/thin cover. Both vary continuously.
vec2 weatherField(vec3 point) {
  vec3 fixedDir=normalize(fixedPoint(point));
  vec2 uv=coordinates(fixedDir);
  float mean=textureLod(cloudMap,uv,6.7).r;
  float local=textureLod(cloudMap,uv,5.1).r;
  float overcast=smoothstep(.17,.68,.60*mean+.40*local);
  float broken=smoothstep(.025,.26,local)*(1.-overcast);
  return vec2(overcast,broken)*smoothstep(.025,.16,length(fixedDir.xy));
}

vec3 duskTint(vec2 weather) {
  vec3 tint=mix(vec3(1.,.73,.36),vec3(1.,.61,.29),weather.y);
  return mix(tint,vec3(.84,.74,.63),weather.x);
}

vec4 march(vec3 ray,float b,float det,float edge,vec2 weather,out float shadow,out float rangeKm) {
  rangeKm=0.;
  shadow=0.;
  const float top=15.5;
  const float cap=top/6371.*(2.+top/6371.);
  if(det+cap<=0.)return vec4(0.);
  vec3 dir=fixedPoint(ray),start=fixedPoint(eye),solar=fixedPoint(sun.xyz);
  float inc=sqrt(max(det,0.));
  float halfChord=sqrt(det+cap);
  float front=-b-halfChord;
  float back=-b-inc;
  // The projected cloud deck stays finite where the ground becomes tangent.
  float grazing=1.-smoothstep(.035,.21,inc);
  float cloudInc=sqrt(max(.00049,det+.0022));
  float footprint=back/(6.2831853*focal*mix(max(.022,inc),cloudInc,grazing));
  float lod=log2(max(1.,float(textureSize(cloudMap,0).x)*footprint*pixelScale));
  // Retain negative LODs until each octave has applied its own frequency.
  float nl=log2(max(.125,footprint*40030./4.));
  vec3 surface=start+dir*back;
  float mu=dot(surface,solar);
  if(det>0. && mu>0.) shadow=(1.-sunThrough(surface,solar,0.,lod,nl))*smoothstep(0.,.03,mu);
  vec3 lightSum=vec3(0.);
  float trans=1.;
  float forwardLobe=pow(max(0.,dot(ray,sun.xyz)),32.);
  float sunset=exp(-abs(dot(eye,sun.xyz)+sqrt(dot(eye,eye)-1.))*9.);
  float horizonLight=pow(max(0.,dot(ray,sun.xyz)),9.);
  // Sample the sunward sky at the high aerosol layer for indirect cloud light.
  float tangentSun=dot(normalize(eye-b*ray),sun.xyz);
  vec3 skylight=atmosphere(true,8.,0.,tangentSun,dot(ray,sun.xyz)).rgb;
  vec3 warmSky=duskTint(weather);
  vec3 bounce=mix(vec3(.22,.38,.65),warmSky,horizonLight*.95);
  bounce+=min(skylight*vec3(.61,.94,.80),vec3(.38,.23,.11));
  vec3 towardSky=normalize(solar+.40*normalize(start));
  float moonFill=max(0.,dot(normalize(eye+ray*back),moon.xyz))*max(0.,-dot(light,moon.xyz));
  // Keep the foreground strata anchored as a ray clears the solid limb.
  // Rays missing Earth continue to the far exit, clipped by pixel coverage.
  float farWeight=smoothstep(0.,edge*1.25,-det);
  float mapKm=40030./float(textureSize(cloudMap,0).x);
  float jitter=texelFetch(grain,ivec2(gl_FragCoord.xy)&ivec2(255),0).r-.5;
  float offset=.5+jitter*mix(.085,.10,grazing);
  float rayLod=lod, rayNoise=nl;
  // Bias the near samples toward cloud tops in thick weather, bases in thin cover.
  float bias=grazing*(.22-.46*weather.x);
  float segment=0., opticalStep=0., skyLod=0., dt=0.;
  for(int i=0;i<48;i++) {
    bool farSide=i>=32;
    if(i==0 || i==32) {
      if(farSide && farWeight<=0.)break;
      dt=farSide ? halfChord/16. : (back-front)/32.;
      segment=dt*6371.;
      float span=segment*sqrt(max(0.,1.-inc*inc));
      // Preserve cross-ray structure while filtering along the integration step.
      float width=span*mix(.82,.69,grazing);
      lod=max(rayLod,log2(max(1.,width/mapKm)));
      nl=max(rayNoise,log2(max(.125,span/4.)));
      skyLod=max(lod+.42,2.15);
      opticalStep=min(1.5,segment)+grazing*1.45*(1.-exp(-max(0.,segment-1.5)*.23));
      if(farSide)opticalStep*=farWeight;
    }
    float t=farSide ? -b+(float(i-32)+offset)*dt : front+(float(i)+offset)*dt;
    float stepScale=1.;
    if(!farSide) {
      float u=(float(i)+offset)/32.;
      t+=bias*(back-front)*u*(1.-u);
      stepScale+=bias*(1.-2.*u);
    }
    vec3 pos=start+dir*t;
    float h=max(0.,(length(pos)-1.)*6371.);
    vec2 uv;
    vec3 column;
    float rho=volume(pos,h,lod,nl,uv,column);
    if(rho<=.003)continue;
    rho*=smoothstep(.003,.013,rho);
    float elevation=dot(pos,solar);
    float lit=smoothstep(-sun.w,sun.w,elevation+sqrt(h*(12742.+h))/6371.);
    float alt=h/top;
    vec3 radiance=vec3(.033,.057,.104)*(.63+.79*alt)*(1.+moonFill);
    float day=smoothstep(-.15,.08,elevation);
    radiance+=vec3(.18,.28,.43)*day*(.54+alt*.68);
    // Diffuse sky bounce remains visible beyond the direct solar terminator.
    float openSky=1.-smoothstep(.16,.95,column.x)*(.88-.68*alt);
    float topLight=exp(-.44*column.y);
    // Optical depth separates a shaded fringe, a luminous interior and a dense core.
    float skin=1.-exp(-rho*6.);
    float interior=skin*(1.-.76*smoothstep(.32,.96,rho));
    float fringe=(1.-skin)*smoothstep(.12,.65,column.x);
    radiance*=1.-fringe*.36;
    float duskSky=cinema*sunset*smoothstep(-.38,-.055,elevation);
    float crest=topLight*(.25+.75*skin);
    float indirect=(.07+.86*alt*alt+.41*openSky*alt)*(.49+.68*openSky);
    // Estimate the sunward sky aperture through neighbouring cloud towers.
    // This is diffuse light only: the Earth still occludes the direct beam.
    if(duskSky>.005) {
      vec3 probe=normalize(pos+towardSky*(9./6371.));
      float neighbor=textureLod(cloudMap,coordinates(probe),skyLod).r;
      float face=smoothstep(-.45,.40,column.x-neighbor+.23*alt);
      float diffuse=indirect*(.58+.46*crest)+.28*crest*interior;
      // Dense decks get cooler ambient fill and warmer isolated openings.
      float opening=face*topLight;
      float bank=smoothstep(.14,.58,neighbor)*smoothstep(.03,.49,column.x);
      float sheltered=bank*(1.-opening);
      diffuse*=(.84+.28*opening+.10*weather.y)*(1.-.42*sheltered);
      radiance*=1.-duskSky*.33*sheltered;
      vec3 shade=mix(vec3(.27,.41,.61),bounce,.18+.82*face);
      radiance+=duskSky*shade*diffuse*(.91+.57*face);
      radiance+=duskSky*mix(warmSky,vec3(1.,.79,.45),opening)*crest*face*skin*(.28+.22*weather.x);
    }
    radiance+=vec3(.09,.18,.32)*duskSky*(1.-topLight)*(.08+.27*alt);
    if(lit>0.) {
      float vis=sunThrough(pos,solar,h,lod,nl);
      float warm=1.-smoothstep(-.035,.32,elevation);
      vec3 tint=mix(vec3(.98,1.,1.),vec3(1.,.56,.22),warm);
      float edgeLight=forwardLobe*(.3+.75*(1.-rho));
      // Two progressively broader scattering orders approximate in-cloud diffusion.
      float second=sqrt(vis), third=sqrt(second);
      float fill=(.22*second+.10*third+.055*day)*(.57+.43*openSky);
      vec3 beamColor=mix(tint,sunlightAt(h,elevation),.68*warm);
      float silver=forwardLobe*warm*(1.-rho)*second*(.66+1.1*topLight);
      radiance+=lit*tint*third*interior*(.10+.25*warm*forwardLobe);
      radiance+=lit*(beamColor*(vis*(.59+.18*cinema+edgeLight)+silver*.62)
                     +mix(tint,vec3(.62,.71,.94),.28)*fill);
    }
    if(day<1.) {
      float city=textureLod(lights,uv,max(lod,1.6+alt)).r;
      radiance+=vec3(1.,.46,.115)*city*city*exp(-.2*h)*.88*(1.-day);
    }
    // A thin sunlit cloud top can remain distinct through the longer air column.
    float crestLight=grazing*lit*topLight*smoothstep(.30,.82,alt)*(.10+.33*forwardLobe);
    radiance+=mix(vec3(.84,.91,1.),warmSky,sunset)*crestLight;
    // Modulate only illuminated material, leaving dark cloud interiors quiet.
    radiance*=1.+column.z*day*(.14+.29*topLight);
    float alpha=1.-exp(-rho*opticalStep*stepScale*.76);
    rangeKm+=t*(trans*alpha);
    lightSum+=radiance*(trans*alpha);
    trans*=1.-alpha;
    if(trans<.006)break;
  }
  rangeKm*=6371./max(.00001,1.-trans);
  return vec4(lightSum,1.-trans)*smoothstep(0.,edge*2.,det+cap);
}
#endif
`;
