/**
 * Offline software renderer for the BorderGuard AI optical assembly.
 * Projection, brushed rings, lens elements, bevelled wafers, studio lights and
 * camera choreography are local to this file. The browser only decodes WebP.
 * Use render-optics.py to resize, encode and verify output.
 */
import { writeSync } from 'node:fs';

const pi = Math.PI;
const turn = 2 * pi;
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = x => clamp(x) ** 2 * (3 - 2 * clamp(x));
const range = (p, a, b) => smooth((p - a) / (b - a));
const unit = (x, y, z) => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};
const rgb = (a, b, t) => a.map((v, i) => mix(v, b[i], t));

// A seamless studio environment with strip lights, a black flag and two
// coloured bounce cards. Materials sample this using their reflection vector.
function studio(x, y, z) {
  const soft = (v, width) => smooth(0.5 + v / width);
  const strip = (v, center, width, edge) => soft(width - Math.abs(v - center), edge);
  const ceiling = soft(y + 0.12, .65);
  const base = rgb([.59, .62, .66], [.95, .955, .97], ceiling);
  const longitude = Math.atan2(x, z);
  const flag = strip(longitude + y * .64, -1.25, .46, .12) * (.38 + .54 * soft(y + .48, .22));
  const cove = strip(y + .12 * x, -.32, .085, .13);
  const stripA = strip(longitude + .32 * y, -.45, .20, .035) * soft(y + .25, .27);
  const stripB = strip(longitude - .44 * y, 1.02, .33, .08);
  const rim = strip(longitude, 2.65, .3, .12);
  const violet = strip(longitude + y * .72, -2.05, .56, .44) * .8;
  const blue = strip(longitude + .66 * y, 1.83, .48, .28) * .66;
  let light = rgb(rgb(rgb(base, [.10, .095, .17], flag), [.32, .26, .43], cove * .72), [.55, .43, .96], violet);
  light = rgb(light, [.60, .79, 1], blue);
  return light.map(v => v + (stripA * .64 + stripB * .55 + rim * .36));
}

const materials = {
  silver: {color: [.91, .92, .99], metal: .89},
  machined: {color: [.72, .72, .82], metal: .91},
  dark: {color: [.32, .31, .43], metal: .83},
  graphite: {color: [.155, .14, .23], metal: .68},
  seam: {color: [.09, .08, .155], metal: .55},
  alloy: {color: [.69, .72, .76], metal: .85},
  foil: {color: [.72, .75, .82], metal: .93},
  chip: {color: [.32, .33, .40], metal: .72},
  ceramic: {color: [.87, .86, .94], metal: .44},
  crystal: {color: [.80, .84, .93], glass: .36},
  edge: {color: [.65, .71, .83], glass: .68},
  clear: {color: [.87, .89, 1], glass: .30},
  lens: {color: [.14, .10, .37], optical: true},
};

// The shield and semiconductor wafers share one bevel sweep topology.
function bezier(a, b, c, d, t) {
  const u = 1 - t;
  return [0, 1].map(i => u ** 3 * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t ** 3 * d[i]);
}
const curves = [
  [[0, 1.52], [.12, 1.52], [.68, 1.31], [1.35, 1.19]],
  [[1.35, 1.19], [1.54, 1.16], [1.60, 1.07], [1.60, .88]],
  [[1.60, .88], [1.60, .63], [1.61, .08], [1.54, -.24]],
  [[1.54, -.24], [1.42, -.91], [.69, -1.53], [.12, -1.78]],
  [[.12, -1.78], [.055, -1.81], [.028, -1.82], [0, -1.82]],
];
const right = curves.flatMap(segment => Array.from({length: 11}, (_, i) => bezier(...segment, i / 11)));
right.push([0, -1.82]);
const shield = right.concat(right.slice(1, -1).reverse().map(([x, y]) => [-x, y]));
function profileShape(square) {
  return shield.map(([x, y]) => {
    const angle = Math.atan2(y, x);
    const c = Math.cos(angle), s = Math.sin(angle);
    const corner = 1.35 / (Math.abs(c) ** 9 + Math.abs(s) ** 9) ** (1 / 9);
    return [mix(x, corner * c, square), mix(y, corner * s, square)];
  });
}
const circle = Array.from({length: 180}, (_, i) => [Math.cos(i * turn / 180), Math.sin(i * turn / 180)]);

function model(p) {
  const opening = range(p, 0, .19);
  const explode = range(p, .16, .35) * (1 - range(p, .47, .65));
  const compute = range(p, .30, .48) * (1 - range(p, .76, .94));
  const reveal = range(p, .55, .71) * (1 - range(p, .77, .94));
  const final = range(p, .82, 1);
  const orbit = Math.sin(p * pi);
  const rx = -.19 - .12 * opening - compute * .47 + .20 * reveal + .10 * final;
  const ry = -.54 + .18 * opening - .76 * explode + .18 * compute + .5 * reveal - .26 * final;
  const rz = -.27 - .16 * orbit + .26 * compute + .06 * final;
  const scale = 1 + .045 * opening - .17 * explode - .13 * compute - .23 * reveal - .05 * final;
  const ax = Math.cos(rx), bx = Math.sin(rx), ay = Math.cos(ry), by = Math.sin(ry), az = Math.cos(rz), bz = Math.sin(rz);
  function rotate(x, y, z) {
    const a = ay * x + by * z, b = -by * x + ay * z;
    const c = ax * y - bx * b;
    return [az * a - bz * c, bz * a + az * c, bx * y + ax * b];
  }
  const meshes = [];
  function sweep(shape, profile, names, options = {}) {
    const {size = 1, dx = 0, dy = 0, dz = 0, alpha = 1, knurls = 0, radiusNoise = 0} = options;
    if (size < .015 || alpha < .01) return;
    const vertices = [], triangles = [];
    const n = shape.length;
    const clockwise = shape === circle || knurls ? 1 : -1;
    for (let k = 0; k < profile.length - 1; k++) {
      const [r1, z1] = profile[k], [r2, z2] = profile[k + 1];
      const length = Math.hypot((r2 - r1), z2 - z1);
      const radial = (z2 - z1) / length, normalZ = (r1 - r2) / length;
      const material = materials[names[k] ?? names[0]];
      for (let i = 0; i < n; i++) {
        const [x, y] = shape[i], prev = shape[(i + n - 1) % n], next = shape[(i + 1) % n];
        const [outX, outY] = unit(clockwise * (next[1] - prev[1]), clockwise * (prev[0] - next[0]), 0);
        const angular = i * turn / n;
        const tooth = knurls ? Math.cos(knurls * angular) : 0;
        const tangent = knurls ? -.5 * Math.sin(knurls * angular) : 0;
        const normal = rotate(...unit(radial * (outX - tangent * outY), radial * (outY + tangent * outX), normalZ));
        for (const [r, z] of [[r1, z1], [r2, z2]]) {
          const radius = r + tooth * radiusNoise;
          const world = rotate(x * radius * size + dx, y * radius * size + dy, z * size + dz);
          const opticalNormal = material.optical && z >= .462
            ? rotate(...unit(x * r / .805 ** 2, y * r / .805 ** 2, (z - .462) / .294 ** 2))
            : normal;
          vertices.push({world, normal: opticalNormal, material, alpha, radial: r / .805, angle: angular});
        }
        const j = (i + 1) % n;
        const a = k * n * 2 + i * 2, b = k * n * 2 + j * 2;
        triangles.push([a, b, b + 1], [a, b + 1, a + 1]);
      }
    }
    meshes.push({vertices, triangles});
  }
  function wafer(size, dz, thickness, top, side, dx = 0, dy = 0) {
    const bevel = Math.min(.038, thickness * .36);
    sweep(profileShape(compute), [[.001, 0], [.94, 0], [.983, bevel * .3], [1, bevel], [1, thickness - bevel], [.989, thickness - bevel * .34], [.962, thickness], [.001, thickness]], [top, side, 'silver', side, 'silver', side, top], {size, dz, dy, dx});
  }
  const spread = compute * 1.53 + explode * .43;
  wafer(.98, -.63 - spread * .97, .13, 'clear', 'edge', reveal * -.28);
  wafer(.936, -.45 - spread * .34, .075, 'clear', 'alloy', reveal * -.12);
  wafer(.99, -.32 + spread * .19, .19, 'crystal', 'edge');
  wafer(.919, -.18 + spread * .37, .045, 'clear', 'crystal', reveal * .16);

  const optics = 1 - compute;
  const upper = .17 + compute * (1 - compute) * 1.38;
  const printed = {vertices: [], triangles: []};
  function trace(a, b, width, material, transform) {
    const [dx,dy] = unit(b[0] - a[0], b[1] - a[1], 0);
    const start = printed.vertices.length;
    for (const [point,sign] of [[a,-1],[b,-1],[b,1],[a,1]]) {
      const [x,y,z] = transform(point[0]-dy*width*sign,point[1]+dx*width*sign);
      printed.vertices.push({world: rotate(x,y,z), normal: rotate(0,0,1), material: materials[material],alpha:1,radial:0,angle:0});
    }
    printed.triangles.push([start,start+1,start+2],[start,start+2,start+3]);
  }
  // The top substrate carries the traces and die into view as the lens recedes.
  const traceZ = -.18 + spread * .37 + .046;
  const waferPlane = (x,y) => [x + reveal*.16,y,traceZ];
  for (const sign of [-1,1]) {
    for(let lane=0;lane<6;lane++){
      const path=[[sign*(.29+lane*.062),-.48],[sign*(.29+lane*.062),-.77-lane*.028],[sign*(.52+lane*.062),-1-lane*.028],[sign*(.52+lane*.062),-1.17+lane*.035]];
      for(let i=1;i<path.length;i++)trace(path[i-1],path[i],.006,'alloy',waferPlane);
      const y=.48+lane*.076;
      trace([sign*.69,y-.2],[sign*.9,y],.005,'alloy',waferPlane);
      trace([sign*.9,y],[sign*1.26,y],.005,'alloy',waferPlane);
    }
  }
  if(compute>.01){
    const die=.51*compute, height=.11*compute;
    sweep(profileShape(1), [[.001,0],[die,0],[die,height*.55],[die*.94,height],[.001,height]], ['chip','silver','foil','chip'], {dx:reveal*.16,dz:traceZ});
    const surface=(x,y)=>[(x*compute)+reveal*.16,y*compute,traceZ+height+.001];
    for(const y of [-.32, -.16, 0, .16, .32]){
      trace([-.42,y],[.10,y],.009,'machined',surface);
      trace([.22,y],[.43,y],.009,'foil',surface);
    }
    trace([.16,-.41],[.16,.41],.013,'silver',surface);
  }
  function lensPart(profile, names, z, options = {}) {
    sweep(circle, profile, names, {size: optics, dz: upper + z, dy: .055 + reveal * .22, ...options});
  }
  lensPart([[.03, -.18], [1.14, -.18], [1.22, -.11], [1.23, -.02], [1.19, .015], [1.09, .02]], ['seam','alloy','machined','silver','dark'], 0);
  lensPart([[1.14, 0], [1.17, .025], [1.17, .19], [1.14, .22], [1.055, .22]], ['silver','machined','silver','graphite'], explode * .05);
  // Micro-machined flutes around the focus collar.
  const fluteCount = 104;
  const flutes = Array.from({length: fluteCount * 6}, (_, i) => [Math.cos(i * turn / (fluteCount * 6)), Math.sin(i * turn / (fluteCount * 6))]);
  sweep(flutes, [[1.14, .045], [1.18, .064], [1.18, .17], [1.145, .186]], ['machined','dark','silver'], {size: optics, dz: upper + explode * .05, dy: .055 + reveal * .22, knurls: fluteCount, radiusNoise: .009});
  lensPart([[1.095, .20], [1.13, .229], [1.13, .27], [1.105, .285], [1.045, .285]], ['seam','silver','machined','alloy'], explode * .18);
  lensPart([[.50, .259], [1.052, .259], [1.085, .30], [1.084, .38], [1.052, .419], [.915, .445], [.875, .409], [.85, .40]], ['seam','silver','graphite','silver','machined','silver','seam'], explode * .54);
  // Angular index marks are geometry physically laid on the angled bezel.
  const engraved = {vertices: [], triangles: []};
  for (let i = 0; i < 80; i++) {
    const a = i * turn / 80, wide = i % 5 === 0 ? .006 : .0037;
    if(a>4.36 && a<5.08)continue;
    const r0 = i % 5 === 0 ? .960 : .984, r1 = 1.008;
    const start = engraved.vertices.length;
    for (const [r, theta] of [[r0,a-wide],[r1,a-wide],[r1,a+wide],[r0,a+wide]]) {
      const z = .421 + (1.052 - r) * .19 + .002;
      engraved.vertices.push({world:rotate(Math.cos(theta)*r*optics,Math.sin(theta)*r*optics+.055+reveal*.22,z*optics+upper+explode*.54),normal: rotate(0,0,1),material:materials.graphite,alpha:1,radial:0,angle:0});
    }
    engraved.triangles.push([start,start+1,start+2],[start,start+2,start+3]);
  }
  meshes.push(engraved);
  // A small engraved identification on the lower bezel instead of an image
  // texture. The inscription stays on the same surface in the exploded view.
  const glyphs = {
    I: [[[0,0],[.55,0]],[[.275,0],[.275,1]],[[0,1],[.55,1]]],
    P: [[[0,0],[0,1],[.49,1],[.66,.84],[.66,.63],[.49,.48],[0,.48]]],
    O: [[[.13,0],[.54,0],[.68,.17],[.68,.83],[.54,1],[.13,1],[0,.83],[0,.17],[.13,0]]],
    T: [[[0,1],[.74,1]],[[.37,1],[.37,0]]],
    C: [[[.65,.80],[.51,1],[.14,1],[0,.83],[0,.16],[.14,0],[.51,0],[.65,.17]]],
    S: [[[.64,.87],[.51,1],[.14,1],[0,.85],[0,.65],[.15,.52],[.51,.48],[.65,.33],[.65,.15],[.51,0],[.13,0],[0,.16]]],
  };
  const mark = 'OPTICS';
  for(let i=0;i<mark.length;i++){
    const glyph=glyphs[mark[i]];
    if(!glyph)continue;
    const a=1.5*pi+(i-(mark.length-1)/2)*.091, cx=Math.cos(a)*.978, cy=Math.sin(a)*.978;
    const plane=(x,y)=>{const s=.068, tx=(x-.34)*s,ty=(y-.5)*s;return [(cx+(-Math.sin(a)*tx-Math.cos(a)*ty))*optics,(cy+(Math.cos(a)*tx-Math.sin(a)*ty))*optics+.055+reveal*.22,(.4405+ty*.19)*optics+upper+explode*.54];};
    for(const path of glyph)for(let k=1;k<path.length;k++)trace(path[k-1],path[k],.055,'graphite',plane);
  }
  meshes.push(printed);
  lensPart([[.43,.32],[.87,.32],[.912,.37],[.903,.441],[.85,.476],[.802,.473],[.77,.455]], ['graphite','seam','dark','graphite','dark','seam'], explode * .94);
  for (let i = 0; i < 4; i++) {
    const r = .854 - i * .015, z = .466 + i * .005;
    lensPart([[r+.008,z-.007],[r+.008,z],[r,z+.003],[r-.01,z-.002]], ['seam','dark','graphite'], explode * .94);
  }
  const dome = [[.0,.44],[.76,.44],[.805,.46]];
  for (let i = 0; i <= 76; i++) {
    const angle = mix(.002, pi * .5, i / 76);
    dome.push([.805 * Math.cos(angle), .462 + .294 * Math.sin(angle)]);
  }
  lensPart(dome, ['lens'], explode * 1.56);
  return {meshes, scale, lift: reveal * -.37, offsetX: -.23 + .15 * explode, opacity: 1 - .25 * reveal};
}

function shade(v) {
  const [x, y, z] = v.world, n = v.normal;
  const view = unit(-x, -y, 9.7 - z);
  const ndv = Math.abs(n[0]*view[0] + n[1]*view[1] + n[2]*view[2]);
  const side = n[0]*view[0] + n[1]*view[1] + n[2]*view[2] >= 0 ? 1 : -1;
  const ref = n.map((value, i) => 2 * ndv * value * side - view[i]);
  const env = studio(...ref), m = v.material;
  const key = .62 + .32 * Math.max(0, (-.46*n[0] + .67*n[1] + .58*n[2]) * side);
  const fresnel = (1 - ndv) ** 3;
  if (m.optical) {
    const r = clamp(v.radial);
    // Nested optical coatings and seven iris blades seen through the dome.
    const blade = ((v.angle / turn + r * .19) * 7) % 1;
    const blue = Math.exp(-((r - .71) ** 2) / .034);
    const edge = Math.exp(-((r - .968) ** 2) / .00016);
    const glint = clamp((Math.max(...env) - .976) * 1.68);
    const xx=r*Math.cos(v.angle), yy=r*Math.sin(v.angle);
    let col = [.042 + .13*r*r + .046*blade, .045+.065*r+.056*blade, .125+.18*r+.10*blade];
    col = rgb(col, [.22,.29,.80], blue * .56);
    const inner=Math.exp(-((Math.hypot(xx+.057, yy-.025)-.365)**2)/.00028);
    const middle=Math.exp(-((Math.hypot(xx+.044, yy-.01)-.543)**2)/.00048);
    const innerLight=.26+.7*Math.max(0,-Math.cos(v.angle-.68));
    col = rgb(col,[.51,.49,.81],inner*innerLight*.75);
    col = rgb(col,[.26,.46,.89],middle*(.21+.60*Math.max(0,Math.cos(v.angle-.52))));
    const skirt=smooth((r-.80)/.14);
    const diffraction=(.5+.5*Math.cos(r*290))**1.8;
    col = rgb(col,[.10+.15*diffraction,.12+.15*diffraction,.26+.22*diffraction],skirt*.73);
    col = rgb(col, [.24,.66,1.0], edge * .69);
    const polygon=.209/Math.cos((v.angle+turn/14)%(turn/7)-turn/14);
    const pupil = 1 - smooth((r - polygon) / .017);
    col = rgb(col,[.025,.023,.074],pupil * .9);
    col = col.map((c,i)=> c + (.032 + fresnel*.52)*env[i]);
    col = rgb(col,[.77,.85,1],glint * (.19 + .36*r));
    const ghost = Math.exp(-((xx+.33)**2/.0042+(yy-.39)**2/.0018));
    col=rgb(col,[.9,.91,1],ghost*.87);
    return [...col,1];
  }
  if (m.glass) {
    const col = m.color.map((c,i)=>.53*c + .47 * env[i] + .14*fresnel);
    return [...col,clamp(m.glass + fresnel * .54 + Math.max(0,Math.max(...env)-1)*.22) * v.alpha];
  }
  return [...m.color.map((c,i)=> c * ((1 - m.metal) * key + m.metal * env[i]) + .07 * fresnel),v.alpha];
}

function render(p, size) {
  const scene = model(p), pixels = new Float32Array(size*size*4), depth = new Float32Array(size*size).fill(-Infinity);
  const opaque = [], glass = [];
  // Keep the foremost lens inside the frame during the longest exploded view.
  // Fit projected geometry, including the perspective magnification of near
  // parts, before applying the authored camera composition.
  let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
  for(const mesh of scene.meshes)for(const v of mesh.vertices){
    const [x,y,z]=v.world, zoom=9.7/(9.7-z);
    const px=x*zoom+scene.offsetX, py=-(y*zoom+scene.lift);
    minX=Math.min(minX,px); maxX=Math.max(maxX,px);
    minY=Math.min(minY,py); maxY=Math.max(maxY,py);
  }
  const cameraScale = Math.min(.228*scene.scale,.885/(maxX-minX),.837/(maxY-minY));
  const centerX=clamp(.50,.055-minX*cameraScale,.945-maxX*cameraScale);
  const centerY=clamp(.455,.038-minY*cameraScale,.875-maxY*cameraScale);
  const pixelScale = size * cameraScale;
  for (const mesh of scene.meshes) {
    const pts = mesh.vertices.map(v => {
      const [x,y,z] = v.world, lens = 9.7 / (9.7 - z);
      const color = shade(v);
      return [size * centerX + pixelScale * (x*lens + scene.offsetX), size * centerY - pixelScale * (y*lens + scene.lift), z, ...color.map((c,i)=>i===3?c:clamp(c))];
    });
    for (const [a,b,c] of mesh.triangles) {
      const tri = [pts[a],pts[b],pts[c]];
      (pts[a][6] >= .996 ? opaque : glass).push(tri);
    }
  }
  const shadowCenter = .893 + p*.005;
  for (let y = Math.floor(size * .67); y < Math.ceil(size * .99); y++) {
    for (let x = Math.floor(size *.08); x < Math.ceil(size*.94); x++) {
      const dx = (x/size-.505), dy = (y/size-shadowCenter) + dx*.035;
      const soft = .147 * Math.exp(-dx*dx/.034 - dy*dy/.00108);
      const near = .112 * Math.exp(-dx*dx/.011 - dy*dy/.00025);
      const i=(y*size+x)*4, a=(soft+near)*scene.opacity;
      if(a > 1/510){ pixels[i]=.30*a;pixels[i+1]=.265*a;pixels[i+2]=.50*a;pixels[i+3]=a; }
    }
  }
  function triangle([a,b,c], transparent) {
    const det = (b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]);
    if (Math.abs(det) < .0001) return;
    const minX = Math.max(0,Math.floor(Math.min(a[0],b[0],c[0]))), maxX = Math.min(size-1,Math.ceil(Math.max(a[0],b[0],c[0])));
    const minY = Math.max(0,Math.floor(Math.min(a[1],b[1],c[1]))), maxY = Math.min(size-1,Math.ceil(Math.max(a[1],b[1],c[1])));
    const bx = (c[1]-a[1])/det, by = -(c[0]-a[0])/det, cx = -(b[1]-a[1])/det, cy = (b[0]-a[0])/det;
    for(let y=minY;y<=maxY;y++){
      let wb=bx*(minX+.5-a[0])+by*(y+.5-a[1]);
      let wc=cx*(minX+.5-a[0])+cy*(y+.5-a[1]);
      for(let x=minX;x<=maxX;x++,wb+=bx,wc+=cx){
        const wa=1-wb-wc;
        if(wb<0||wc<0||wa<0) continue;
        const id=y*size+x, z=wa*a[2]+wb*b[2]+wc*c[2];
        if(z<depth[id]) continue;
        const alpha=transparent?wa*a[6]+wb*b[6]+wc*c[6]:1;
        if(!transparent)depth[id]=z;
        for(let k=0;k<3;k++) pixels[id*4+k]=alpha*(wa*a[k+3]+wb*b[k+3]+wc*c[k+3])+(1-alpha)*pixels[id*4+k];
        pixels[id*4+3]=alpha+(1-alpha)*pixels[id*4+3];
      }
    }
  }
  opaque.forEach(tri=>triangle(tri,false));
  glass.sort((a,b)=>(a[0][2]+a[1][2]+a[2][2])-(b[0][2]+b[1][2]+b[2][2])).forEach(tri=>triangle(tri,true));
  const output=Buffer.allocUnsafe(size*size*4);
  for(let i=0;i<pixels.length;i+=4){
    const a=pixels[i+3], inv=a>0?255/a:0;
    for(let k=0;k<3;k++)output[i+k]=Math.round(clamp(pixels[i+2-k]*inv,0,255));
    output[i+3]=Math.round(255*a);
  }
  return output;
}

const [first, last, resolution] = process.argv.slice(2).map(Number);
for (let frame = first; frame <= last; frame++) {
  const output = render(frame / 179, resolution);
  let written = 0;
  while (written < output.length) written += writeSync(1, output, written, output.length - written);
}
