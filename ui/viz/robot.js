const VS = 'attribute vec3 p;attribute vec3 n;uniform mat4 m;uniform mat4 vp;uniform mat3 nm;varying vec3 vn;varying vec3 vw;void main(){vec4 w=m*vec4(p,1.);vw=w.xyz;vn=normalize(nm*n);gl_Position=vp*w;}';
const FS = 'precision mediump float;varying vec3 vn;varying vec3 vw;uniform vec3 col;uniform float em;uniform float gl;uniform vec3 eye;uniform float t;void main(){vec3 N=normalize(vn);vec3 V=normalize(eye-vw);vec3 L1=normalize(vec3(-.5,.8,.7));vec3 L2=normalize(vec3(.9,.2,.4));float d=max(dot(N,L1),0.)*.85+max(dot(N,L2),0.)*.4;float s=pow(max(dot(reflect(-L1,N),V),0.),gl)*.6;float f=pow(1.-max(dot(N,V),0.),3.8);vec3 rim=mix(vec3(0.,.9,1.),vec3(.55,.35,1.),.5+.5*sin(t*.8));vec3 c=col*(.16+d)+vec3(.6,.85,1.)*s+rim*f*.9+col*em;gl_FragColor=vec4(c,1.);}';

const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
};
const id = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const tr = (x, y, z) => { const o = id(); o[12] = x; o[13] = y; o[14] = z; return o; };
const sc = (x, y, z) => { const o = id(); o[0] = x; o[5] = y; o[10] = z; return o; };
const rx = (a) => { const o = id(); const c = Math.cos(a), s = Math.sin(a); o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o; };
const ry = (a) => { const o = id(); const c = Math.cos(a), s = Math.sin(a); o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o; };
const rz = (a) => { const o = id(); const c = Math.cos(a), s = Math.sin(a); o[0] = c; o[1] = s; o[4] = -s; o[5] = c; return o; };
const persp = (fov, asp, n, f) => {
  const o = new Float32Array(16); const t = 1 / Math.tan(fov / 2);
  o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
  return o;
};
const rot3 = (m) => new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);

function sphere(la, lo) {
  const v = [];
  const pt = (i, j) => {
    const th = i / la * Math.PI; const ph = j / lo * Math.PI * 2;
    const x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = Math.sin(th) * Math.sin(ph);
    return [x, y, z, x, y, z];
  };
  for (let i = 0; i < la; i++) for (let j = 0; j < lo; j++) {
    const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
    v.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  return new Float32Array(v);
}
function cylinder(seg) {
  const v = [];
  for (let j = 0; j < seg; j++) {
    const a0 = j / seg * Math.PI * 2, a1 = (j + 1) / seg * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    v.push(c0, -.5, s0, c0, 0, s0, c1, -.5, s1, c1, 0, s1, c1, .5, s1, c1, 0, s1);
    v.push(c0, -.5, s0, c0, 0, s0, c1, .5, s1, c1, 0, s1, c0, .5, s0, c0, 0, s0);
    v.push(0, .5, 0, 0, 1, 0, c0, .5, s0, 0, 1, 0, c1, .5, s1, 0, 1, 0);
    v.push(0, -.5, 0, 0, -1, 0, c1, -.5, s1, 0, -1, 0, c0, -.5, s0, 0, -1, 0);
  }
  return new Float32Array(v);
}
function torus(R, r, ns, nr) {
  const v = [];
  const pt = (i, j) => {
    const u = i / ns * Math.PI * 2; const w = j / nr * Math.PI * 2;
    const cx = Math.cos(u) * R, cz = Math.sin(u) * R;
    const nx = Math.cos(u) * Math.cos(w), ny = Math.sin(w), nz = Math.sin(u) * Math.cos(w);
    return [cx + nx * r, ny * r, cz + nz * r, nx, ny, nz];
  };
  for (let i = 0; i < ns; i++) for (let j = 0; j < nr; j++) {
    const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
    v.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  return new Float32Array(v);
}
function box() {
  const f = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const v = [];
  for (const [nx, ny, nz] of f) {
    const a = nx ? [0, 0, 1] : ny ? [0, 0, 1] : [0, 1, 0];
    const b = [ny * a[2] - nz * a[1], nz * a[0] - nx * a[2], nx * a[1] - ny * a[0]];
    const q = (s, t) => [nx * .5 + a[0] * s * .5 + b[0] * t * .5, ny * .5 + a[1] * s * .5 + b[1] * t * .5, nz * .5 + a[2] * s * .5 + b[2] * t * .5, nx, ny, nz];
    v.push(...q(-1, -1), ...q(1, -1), ...q(1, 1), ...q(-1, -1), ...q(1, 1), ...q(-1, 1));
  }
  return new Float32Array(v);
}

const NAVY = [.09, .16, .32];
const STEEL = [.62, .72, .86];
const BLACK = [.015, .025, .05];
const CYAN = [0, .9, 1];
const VIOLET = [.6, .35, 1];

export function createRobot(canvas, options = {}) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const bust = options.view === 'bust';
  const compile = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
  const vs = compile(gl.VERTEX_SHADER, VS); const fs = compile(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return null;
  const prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const loc = (n) => gl.getUniformLocation(prog, n);
  const U = { m: loc('m'), vp: loc('vp'), nm: loc('nm'), col: loc('col'), em: loc('em'), gl: loc('gl'), eye: loc('eye'), t: loc('t') };
  const aP = gl.getAttribLocation(prog, 'p'); const aN = gl.getAttribLocation(prog, 'n');
  const mk = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return { b, n: data.length / 6 }; };
  const G = { sph: mk(sphere(20, 28)), cyl: mk(cylinder(28)), box: mk(box()), ringA: mk(torus(2.35, .028, 72, 6)), ringB: mk(torus(2.75, .02, 72, 6)) };
  gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0);

  const pointer = { x: 0, y: 0 }; const look = { x: 0, y: 0 };
  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    pointer.x = Math.max(-1, Math.min(1, ((e.clientX - (r.left + r.width / 2)) / Math.max(innerWidth, 1)) * 2.4));
    pointer.y = Math.max(-1, Math.min(1, ((e.clientY - (r.top + r.height / 2)) / Math.max(innerHeight, 1)) * 2.4));
  };
  addEventListener('pointermove', onMove, { passive: true });

  let w = 0; let h = 0; let raf = 0; let running = false; let last = 0; let t0 = 0;
  const maxDpr = options.maxDpr || 2;
  const fit = () => {
    const dpr = Math.min(devicePixelRatio || 1, maxDpr);
    const cw = Math.max(1, Math.round(canvas.clientWidth * dpr)); const ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (cw !== w || ch !== h) { w = cw; h = ch; canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
  };

  const draw = (geo, model, color, emis, shine) => {
    const g = G[geo];
    gl.bindBuffer(gl.ARRAY_BUFFER, g.b);
    gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(aN); gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 24, 12);
    gl.uniformMatrix4fv(U.m, false, model);
    gl.uniformMatrix3fv(U.nm, false, rot3(model));
    gl.uniform3fv(U.col, color); gl.uniform1f(U.em, emis); gl.uniform1f(U.gl, shine || 36);
    gl.drawArrays(gl.TRIANGLES, 0, g.n);
  };

  const render = (ms) => {
    fit();
    const t = ms / 1000;
    look.x += (pointer.x - look.x) * .08; look.y += (pointer.y - look.y) * .08;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const dist = bust ? 4.4 : 7.4; const camY = bust ? .15 : -.3;
    const eye = [0, camY, dist];
    const vp = mul(persp(bust ? .78 : .8, w / h, .1, 40), tr(0, -camY, -dist));
    gl.uniformMatrix4fv(U.vp, false, vp); gl.uniform3fv(U.eye, eye); gl.uniform1f(U.t, t);

    const bob = Math.sin(t * 1.4) * .08;
    const world = mul(tr(0, bob + (bust ? 0 : .35), 0), mul(ry(Math.sin(t * .5) * .25 + look.x * .5), rx(look.y * .12)));
    const pulse = .6 + .4 * Math.sin(t * 3);

    if (!bust) {
      draw('sph', mul(world, mul(tr(0, -1.95, 0), sc(1.35, .95, .8))), NAVY, .04, 30);
      draw('sph', mul(world, mul(tr(-1.5, -1.55, 0), sc(.5, .42, .5))), [.16, .3, .6], .06, 40);
      draw('sph', mul(world, mul(tr(1.5, -1.55, 0), sc(.5, .42, .5))), [.16, .3, .6], .06, 40);
      draw('sph', mul(world, mul(tr(0, -1.75, .62), sc(.2, .2, .12))), CYAN, 1.2 + pulse, 20);
      draw('cyl', mul(world, mul(tr(0, -1.1, 0), sc(.32, .5, .32))), [.2, .24, .34], 0, 20);
      draw('ringA', mul(world, mul(ry(t * .6), mul(rz(.35), tr(0, -.2, 0)))), CYAN, 1.6, 12);
      draw('ringB', mul(world, mul(ry(-t * .4), mul(rz(-.5), tr(0, -.2, 0)))), VIOLET, 1.4, 12);
    }

    const headBase = mul(world, mul(ry(look.x * .55), rx(look.y * .3)));
    const hm = (m) => mul(headBase, m);
    draw('sph', hm(sc(1, 1.08, .96)), STEEL.map((v, i) => v * [.55, .6, .75][i]), .05, 60);
    draw('sph', hm(mul(tr(0, .06, .46), sc(.84, .58, .6))), BLACK, 0, 80);
    const blink = Math.sin(t * .9 + Math.sin(t * .31) * 2) > .985 ? .08 : 1;
    const eyeE = 2 + pulse * .6;
    draw('sph', hm(mul(tr(-.34, .1, .98), sc(.2, .1 * blink, .05))), CYAN, eyeE, 10);
    draw('sph', hm(mul(tr(.34, .1, .98), sc(.2, .1 * blink, .05))), CYAN, eyeE, 10);
    draw('box', hm(mul(tr(0, -.34, .92), sc(.5, .035, .04))), VIOLET, 1.4 + pulse, 10);
    for (const s of [-1, 1]) {
      draw('cyl', hm(mul(tr(s * 1.04, 0, 0), mul(rz(Math.PI / 2), sc(.8, .3, .8)))), NAVY, .05, 40);
      draw('cyl', hm(mul(tr(s * 1.2, 0, 0), mul(rz(Math.PI / 2), sc(.58, .05, .58)))), CYAN, 1.4 + pulse * .6, 10);
      draw('cyl', hm(mul(tr(s * .78, .55, 0), mul(rz(s * .4), sc(.07, .9, .07)))), [.2, .26, .4], 0, 20);
    }
    draw('cyl', hm(mul(tr(0, 1.32, 0), sc(.05, .45, .05))), [.3, .36, .5], 0, 20);
    draw('sph', hm(mul(tr(0, 1.58, 0), sc(.11, .11, .11))), CYAN, 1.5 + pulse, 10);
  };

  const loop = (now) => {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (!canvas.isConnected) { api.destroy(); return; }
    const gap = 1000 / (options.fps || 60);
    if (now - last < gap - 1) return;
    last = now;
    if (!t0) t0 = now;
    render(now - t0);
  };
  const api = {
    start() { if (running) return; running = true; raf = requestAnimationFrame(loop); },
    stop() { running = false; cancelAnimationFrame(raf); },
    still() { api.stop(); render(1200); },
    destroy() {
      api.stop();
      removeEventListener('pointermove', onMove);
      const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    },
  };
  return api;
}
