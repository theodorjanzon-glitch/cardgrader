// Tiny WebGL viewer with orbit controls for previewing the stand.

const VS = `
attribute vec3 aPos; attribute vec3 aNor;
uniform mat4 uProj, uView, uModel; uniform mat3 uRot;
varying vec3 vNor; varying vec3 vPos;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vPos = wp.xyz; vNor = uRot * aNor;
  gl_Position = uProj * uView * wp;
}`;
const FS = `
precision mediump float;
uniform vec3 uColor; uniform float uAlpha; uniform vec3 uEye;
varying vec3 vNor; varying vec3 vPos;
void main() {
  vec3 n = normalize(vNor);
  if (!gl_FrontFacing) n = -n;
  vec3 L1 = normalize(vec3(0.5, -0.7, 0.9)), L2 = normalize(vec3(-0.6, 0.5, 0.4));
  float d1 = max(dot(n, L1), 0.0), d2 = max(dot(n, L2), 0.0);
  vec3 v = normalize(uEye - vPos);
  float spec = pow(max(dot(n, normalize(L1 + v)), 0.0), 48.0) * 0.22;
  vec3 c = uColor * (0.28 + 0.62 * d1 + 0.22 * d2) + spec;
  gl_FragColor = vec4(c, uAlpha);
}`;

function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
function lookAt(e, c, u) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
  let l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
  l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
}
export function translation(x, y, z) { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]; }

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: true });
    if (!gl) throw new Error('WebGL not available');
    this.gl = gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    this.prog = prog;
    this.loc = {};
    for (const n of ['aPos', 'aNor']) this.loc[n] = gl.getAttribLocation(prog, n);
    for (const n of ['uProj', 'uView', 'uModel', 'uRot', 'uColor', 'uAlpha', 'uEye']) this.loc[n] = gl.getUniformLocation(prog, n);
    this.objects = [];
    this.yaw = -35; this.pitch = 24; this.dist = 520; this.target = [0, 0, 70];
    this.cache = new Map();
    this.attachControls();
    this.resize();
    window.addEventListener('resize', () => { this.resize(); this.render(); });
  }

  buffers(mesh) {
    let b = this.cache.get(mesh);
    if (b) return b;
    const gl = this.gl, P = mesh.pos, T = mesh.idx;
    const data = new Float32Array(T.length * 6);
    let o = 0;
    for (let t = 0; t < T.length; t += 3) {
      const a = T[t] * 3, bb = T[t + 1] * 3, c = T[t + 2] * 3;
      const ux = P[bb] - P[a], uy = P[bb + 1] - P[a + 1], uz = P[bb + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (const k of [a, bb, c]) { data[o++] = P[k]; data[o++] = P[k + 1]; data[o++] = P[k + 2]; data[o++] = nx; data[o++] = ny; data[o++] = nz; }
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    b = { buf, count: T.length };
    this.cache.set(mesh, b);
    return b;
  }

  setObjects(list) {
    this.objects = list;
    this.render();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr)), h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  render() {
    const gl = this.gl;
    this.resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.prog);
    const yaw = (this.yaw * Math.PI) / 180, pitch = (this.pitch * Math.PI) / 180;
    const t = this.target;
    const eye = [t[0] + this.dist * Math.cos(pitch) * Math.sin(yaw), t[1] - this.dist * Math.cos(pitch) * Math.cos(yaw), t[2] + this.dist * Math.sin(pitch)];
    gl.uniformMatrix4fv(this.loc.uProj, false, perspective(0.6, this.canvas.width / this.canvas.height, 5, 4000));
    gl.uniformMatrix4fv(this.loc.uView, false, lookAt(eye, t, [0, 0, 1]));
    gl.uniform3fv(this.loc.uEye, eye);
    const opaque = this.objects.filter((o) => (o.alpha ?? 1) >= 1), clear = this.objects.filter((o) => (o.alpha ?? 1) < 1);
    for (const pass of [opaque, clear]) {
      if (pass === clear) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
      for (const o of pass) {
        const b = this.buffers(o.mesh);
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
        gl.enableVertexAttribArray(this.loc.aPos);
        gl.vertexAttribPointer(this.loc.aPos, 3, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(this.loc.aNor);
        gl.vertexAttribPointer(this.loc.aNor, 3, gl.FLOAT, false, 24, 12);
        const M = o.matrix || translation(0, 0, 0);
        gl.uniformMatrix4fv(this.loc.uModel, false, M);
        gl.uniformMatrix3fv(this.loc.uRot, false, [M[0], M[1], M[2], M[4], M[5], M[6], M[8], M[9], M[10]]);
        gl.uniform3fv(this.loc.uColor, o.color);
        gl.uniform1f(this.loc.uAlpha, o.alpha ?? 1);
        gl.drawArrays(gl.TRIANGLES, 0, b.count);
      }
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  attachControls() {
    const c = this.canvas;
    const pts = new Map();
    let lastPinch = 0;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) {
        this.yaw += (e.clientX - prev[0]) * 0.4;
        this.pitch = Math.max(-5, Math.min(89, this.pitch + (e.clientY - prev[1]) * 0.3));
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (lastPinch) this.dist = Math.max(150, Math.min(1600, this.dist * (lastPinch / d)));
        lastPinch = d;
      }
      this.render();
    });
    const up = (e) => { pts.delete(e.pointerId); lastPinch = 0; };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.dist = Math.max(150, Math.min(1600, this.dist * Math.exp(e.deltaY * 0.001)));
      this.render();
    }, { passive: false });
  }
}
