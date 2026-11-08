// Metaballs on the GPU, ported from the h-raylib shader: each ball raises an
// r^2/d^2 field, the surface sits at field 1, and colour is the field-weighted
// average. Additive blending, so overlapping fluorescence channels mix.

export interface Blob {
  x: number;
  y: number;
  r: number;
  colour: readonly [number, number, number];
}

const MAX_BALLS = 40;

const vertSrc = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const fragSrc = `#version 300 es
precision highp float;
uniform vec4 uBalls[${MAX_BALLS}];
uniform vec3 uColr[${MAX_BALLS}];
uniform int uCount;
uniform float uH;
uniform float uPx;
out vec4 outColor;

void main() {
  vec2 p = vec2(gl_FragCoord.x, uH - gl_FragCoord.y) / uPx;
  float field = 0.0;
  vec3 csum = vec3(0.0);
  for (int i = 0; i < ${MAX_BALLS}; i++) {
    if (i >= uCount) break;
    vec4 b = uBalls[i];
    vec2 d = p - b.xy;
    float w = b.z * b.z / (dot(d, d) + 2.0);
    field += w;
    csum += w * uColr[i];
  }
  if (field < 0.004) { outColor = vec4(0.0); return; }
  vec3 cavg = csum / field;
  float glow = clamp(field, 0.0, 1.0);
  float body = smoothstep(0.92, 1.10, field);
  float rim = smoothstep(0.70, 1.00, field) * (1.0 - smoothstep(1.00, 1.45, field));
  vec3 bodyC = cavg * (1.25 + 0.9 * rim);
  vec3 haloC = cavg * glow * glow * glow * 0.75;
  vec3 rgb = mix(haloC, bodyC, body);
  float a = max(glow * glow * glow * 0.9, body);
  outColor = vec4(rgb, a);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("could not create shader");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

export class MetaballLayer {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly ballsLoc: WebGLUniformLocation | null;
  private readonly colsLoc: WebGLUniformLocation | null;
  private readonly countLoc: WebGLUniformLocation | null;
  private readonly hLoc: WebGLUniformLocation | null;
  private readonly pxLoc: WebGLUniformLocation | null;
  private readonly balls = new Float32Array(MAX_BALLS * 4);
  private readonly cols = new Float32Array(MAX_BALLS * 3);
  private px = 1;
  private height = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error("webgl2 is not available");
    this.gl = gl;

    const program = gl.createProgram();
    if (!program) throw new Error("could not create program");
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertSrc));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragSrc));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`program link failed: ${gl.getProgramInfoLog(program)}`);
    }
    this.program = program;
    gl.useProgram(program);

    // Two triangles covering clip space.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const aPos = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    this.ballsLoc = gl.getUniformLocation(program, "uBalls[0]");
    this.colsLoc = gl.getUniformLocation(program, "uColr[0]");
    this.countLoc = gl.getUniformLocation(program, "uCount");
    this.hLoc = gl.getUniformLocation(program, "uH");
    this.pxLoc = gl.getUniformLocation(program, "uPx");

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.clearColor(0, 0, 0, 0);
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const w = Math.max(1, Math.round(cssWidth * dpr));
    const h = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
    this.px = w / 1280;
    this.height = h;
  }

  draw(blobs: readonly Blob[]): void {
    const gl = this.gl;
    const n = Math.min(blobs.length, MAX_BALLS);
    for (let i = 0; i < n; i++) {
      const b = blobs[i];
      this.balls[i * 4] = b.x;
      this.balls[i * 4 + 1] = b.y;
      this.balls[i * 4 + 2] = b.r;
      this.balls[i * 4 + 3] = 0;
      this.cols[i * 3] = b.colour[0];
      this.cols[i * 3 + 1] = b.colour[1];
      this.cols[i * 3 + 2] = b.colour[2];
    }

    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    if (this.ballsLoc) gl.uniform4fv(this.ballsLoc, this.balls);
    if (this.colsLoc) gl.uniform3fv(this.colsLoc, this.cols);
    if (this.countLoc) gl.uniform1i(this.countLoc, n);
    if (this.hLoc) gl.uniform1f(this.hLoc, this.height);
    if (this.pxLoc) gl.uniform1f(this.pxLoc, this.px);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
