// All intersections use Earth radii and the same inertial frame as the ephemeris.
export const cloudShader = `
    #if ULTRA
      const int layers = 3;
    #elif ATLAS
      const int layers = 1;
    #else
      const int layers = 2;
    #endif

    float shell(int layer) {
      float km = layer == 0 ? 1.8 : (layer == 1 ? 5.5 : 11.);
      return 1.+km*(1.+.32*cinema)/6371.;
    }

    vec2 cloudUV(vec3 position) {
      vec3 q = eqd*normalize(position);
      return vec2(.5+(atan(q.y,q.x)-angle)/6.283185307,.5-asin(clamp(q.z,-1.,1.))/3.14159265);
    }

    // Filter compressed longitudes near the poles. Cap the isotropic bias so
    // the last mip levels do not smear lower latitudes into the polar cap.
    float mapFootprint(vec2 uv, float footprint) {
      float pole = min(uv.y,1.-uv.y);
      return footprint/clamp(pole*10.,.32,1.);
    }

    float polarDetail = 1.;
    float pixelScale = 1.;

    // Break up repeated silhouettes with a smooth, Earth-fixed shear field.
    // Apply exactly the same displacement to view, shading and shadow samples.
    vec2 weatherUV(vec2 uv, int layer) {
      #if ULTRA
        vec2 shear = textureLod(grain,uv*vec2(32.,16.)+float(layer)*.31,3.).rg-.5;
        uv += clamp(shear*7.,-.55,.55)*vec2(.00071,.00142)*polarDetail;
        uv.x += layer == 2 ? -.00044 : float(layer)*.00026;
      #endif
      return uv;
    }

    // The source is a single coverage composite, not a meteorological vertical profile.
    // Partition it by density and regional structure. Both ray paths use the same field.
    float density(vec2 uv, int layer, float lod, out float base) {
      base = textureLod(cloudMap,uv,lod).r;
      #if ATLAS
        return smoothstep(.015,.85,base);
      #else
        float region = textureLod(cloudMap,uv,max(4.,lod)).r;
        float tower = smoothstep(.31,.79,base*.64+region*.36);
        float middle = smoothstep(.08,.5,region+.24*base);
        float weight = layer == 0 ? 1.-.82*middle : .94*middle;
        #if ULTRA
          if (layer == 1) weight *= 1.-.71*tower;
          if (layer == 2) weight = .91*tower;
          vec2 uvNoise = uv*vec2(64.,32.)+float(layer)*.27;
          float noise = textureLod(grain,uvNoise,lod+.45).r-.5;
          noise *= polarDetail;
          weight *= 1.+noise*(1.-base)*1.18;
        #endif
        return clamp(base*weight*1.33,0.,.98);
      #endif
    }

    // Positive exit root from a receiver inside each overlying shell.
    float transmission(vec3 receiver, int fromLayer, float footprint) {
      float b = dot(receiver,sun.xyz);
      float r2 = dot(receiver,receiver);
      float lightLeft = 1.;
      for (int j = fromLayer+1; j < layers; ++j) {
        float r = shell(j);
        float t = sqrt(max(0.,b*b+r*r-r2))-b;
        vec2 uv = weatherUV(cloudUV(receiver+sun.xyz*t),j);
        float penumbra = t*sun.w/6.2831853;
        float lod = log2(max(1.,float(textureSize(cloudMap,0).x)*max(footprint,penumbra)*pixelScale));
        float source;
        float coverage = density(uv,j,lod+.25,source);
        lightLeft *= 1.-min(.97,coverage*(1.22+.32*cinema));
      }
      return lightLeft;
    }

    // Composite the near intersections from the lowest shell toward the camera.
    vec4 cloudLayers(vec3 ray, float b, float det, float edge) {
      vec4 stack = vec4(0.);
      float texels = float(textureSize(cloudMap,0).x);
      for (int i = 0; i < layers; ++i) {
        float radius = shell(i);
        float delta = radius*radius-1.;
        float hit = det+delta;
        if (hit <= -edge) continue;
        float incidence = sqrt(max(0.,hit));
        float path = -b-incidence;
        vec3 pos = eye+ray*path;
        vec2 baseUV = cloudUV(pos);
        vec2 uv = weatherUV(baseUV,i);
        float footprint = path/(6.2831853*focal*max(.025,incidence));
        float lod = log2(max(1.,texels*footprint*pixelScale));
        float source;
        float cover = density(uv,i,lod,source);
        if (cover < .002) continue;
        float alpha = min(.98,cover*(1.07+.22*cinema))*smoothstep(-edge,edge,hit);
        vec3 normal = pos/radius;
        float elevation = dot(normal,sun.xyz);
        // A raised observer sees the solar disk before the ground does.
        float clearance = dot(pos,sun.xyz)+sqrt(delta);
        float sunlight = smoothstep(-sun.w,sun.w,clearance);
        float moonFill = max(0.,dot(normal,moon.xyz))*max(0.,-dot(light,moon.xyz));
        vec3 radiance = vec3(.029,.047,.087)*(1.+moonFill);
        float warm = 1.-smoothstep(-.025,.36,elevation);
        radiance += vec3(.10,.14,.21)*smoothstep(-.14,.06,elevation);
        if (sunlight > 0.) {
          float illumination = transmission(pos,i,footprint);
          float relief = 0.;
          #if !ATLAS
            // Differentiate longitude and latitude along the sunlight tangent.
            // Both relief taps lie within 8 km of the original shell hit.
            vec3 q = eqd*normal;
            vec3 s = eqd*sun.xyz;
            float inv = inversesqrt(max(.0001,dot(q.xy,q.xy)));
            vec2 tangent = vec2((q.x*s.y-q.y*s.x)*inv,2.*(q.z*elevation-s.z))*inv;
            vec2 towards = uv+tangent*(.00125/6.283185307);
            relief = source-textureLod(cloudMap,towards,lod).r;
            #if ULTRA
              relief += .62*(source-textureLod(cloudMap,mix(uv,towards,.44),lod).r);
            #endif
          #endif
          // Grazing light separates the sunlit edge from the shaded interior.
          float face = clamp(.55+relief*(.70+.48*cinema)*mix(.48,1.,warm),.08,1.27);
          float scatter = .16*warm*max(0.,dot(ray,sun.xyz))*(1.-cover);
          vec3 tint = mix(vec3(1.,.98,.94),mix(vec3(1.,.63,.32),vec3(1.,.70,.30),cinema),warm);
          float beam = (.95+.38*cinema)*face*mix(.17+.15*(1.-warm),1.,illumination);
          float shade = cinema*warm*(1.-illumination*clamp(face*1.6,0.,1.));
          radiance += vec3(.014,.032,.068)*shade*sunlight;
          scatter *= 1.+cinema*.68*illumination;
          radiance += tint*sunlight*(beam+scatter);
        }
        stack = mix(stack,vec4(radiance,1.),alpha);
      }
      return stack;
    }
`;
