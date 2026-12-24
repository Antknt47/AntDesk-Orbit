import assert from 'node:assert/strict';
import { cloudShader } from '../src/clouds.ts';

// At 0.29 degrees solar elevation the 11 km exit lies 3.09 degrees east
// from the ground and 2.80 degrees east from a 1.8 km receiver.
// Neutral grain leaves the upper layer's fixed -0.158 degree texture shift.
export async function verifyCloudShadows(browser) {
  const page = await browser.newPage();
  const results = await page.evaluate(code => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const program = gl.createProgram();
    function attach(type,source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    attach(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}');
    attach(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;
      #define ATLAS 0
      #define ULTRA 1
      uniform sampler2D cloudMap, grain;
      uniform float cinema;
      const float focal=800., angle=0.;
      const mat3 eqd=mat3(1.);
      const vec3 eye=vec3(1.063,0.,0.),light=vec3(1.,0.,0.);
      const vec4 moon=vec4(0.), sun=vec4(.005,.9999875,0.,.00465);
      out vec4 pixel;
      ${code}
      void main(){
        if (cinema < 0.) {
          pixel = vec4(mapFootprint(vec2(.5,.5),.2),mapFootprint(vec2(.5,.05),.2),
                       mapFootprint(vec2(.5,.95),.2),mapFootprint(vec2(.5,1.),.2));
          return;
        }
        vec3 axis = vec3(1.,0.,0.);
        pixel = vec4(transmission(axis,-1,.0001),transmission(axis*shell(0),0,.0001),
                     transmission(axis*shell(2),2,.0001),1.);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,1,1,0,gl.RG,gl.UNSIGNED_BYTE,new Uint8Array([128,128]));
    gl.uniform1i(gl.getUniformLocation(program,'grain'),1);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0,0,1,1);
    const row = new Uint8Array(4096);
    return [[0,1],[1,1],[0,-1],[-1,1]].map(([cinema,sign]) => {
      gl.uniform1f(gl.getUniformLocation(program,'cinema'),cinema);
      for (let x=0;x<row.length;x++) {
        const longitude = sign*((x+.5)*360/row.length-180);
        row[x] = longitude>2.59 && longitude<3.0 ? 255 : 0;
      }
      gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,4096,1,0,gl.RED,gl.UNSIGNED_BYTE,row);
      gl.drawArrays(gl.TRIANGLES,0,3);
      const rgba = new Uint8Array(4);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      if (cinema<0) return [...rgba];
      return [...rgba.slice(0,3),gl.getError()];
    });
  },cloudShader);
  await page.close();
  const [natural,raised,opposite,filter] = results;
  const [equator,north,south,pole] = filter;
  assert.ok(Math.abs(equator-51)<=1 && north>equator && Math.abs(north-south)<=1 &&
    pole>=north && pole<205, 'Pole filtering must be symmetric and bounded: '+filter);
  assert.ok(natural[0]<50 && natural[1]<50 && natural[2]===255 && !natural[3],JSON.stringify(results));
  assert.ok(raised[0]>natural[0]+100 && raised[1]>natural[1]+100 && !raised[3],JSON.stringify(results));
  assert.deepEqual(opposite,[255,255,255,0]);
  console.log('Shell transmission and polar filtering',results);
}
