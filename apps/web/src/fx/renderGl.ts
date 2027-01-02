import { FLOATS } from './sim.ts';
import { getTexture } from './textures.ts';
import type { Layer, Renderer } from './render.ts';

const VS = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec4 pos;   // x y 大小 旋转
layout(location=2) in vec4 col;   // r g b a
uniform vec2 view;
out vec2 uv; out vec4 c;
void main(){
  float s=sin(pos.w), k=cos(pos.w);
  vec2 p=vec2(corner.x*k-corner.y*s, corner.x*s+corner.y*k)*pos.z*0.5+pos.xy;
  gl_Position=vec4(p.x/view.x*2.0-1.0, 1.0-p.y/view.y*2.0, 0.0, 1.0);
  uv=corner*0.5+0.5; c=col;
}`;
const FS = `#version 300 es
precision mediump float;
in vec2 uv; in vec4 c; uniform sampler2D tex; out vec4 o;
void main(){ vec4 t=texture(tex,uv); float a=t.a*c.a; o=vec4(c.rgb*a, a); }`;

export function createGlRenderer(canvas: HTMLCanvasElement, cap: number): Renderer | null {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
  const prog = gl.createProgram()!;
  if (!vs || !fs) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const view = gl.getUniformLocation(prog, 'view');

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const inst = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, inst);
  gl.bufferData(gl.ARRAY_BUFFER, cap * FLOATS * 4, gl.DYNAMIC_DRAW);
  for (const [loc, off] of [[1, 0], [2, 4]] as const) {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, FLOATS * 4, off * 4);
    gl.vertexAttribDivisor(loc, 1);
  }
  gl.enable(gl.BLEND);

  const texs = new Map<string, WebGLTexture>();
  const texFor = (name: string) => {
    let t = texs.get(name);
    if (!t) {
      const src = getTexture(name, () => texs.delete(name));
      t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      texs.set(name, t);
    }
    return t;
  };

  return {
    kind: 'webgl2',
    draw(layers: Layer[], w: number, h: number) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(view, w, h);
      for (const l of layers) {
        if (l.count === 0) continue;
        if (l.blend === 'add') gl.blendFunc(gl.ONE, gl.ONE);
        else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindTexture(gl.TEXTURE_2D, texFor(l.texture));
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, l.data, 0, l.count * FLOATS);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.count);
      }
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
