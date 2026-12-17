// entry.ts
import fs from "node:fs";

// ../adel-office/CAD/markup/src/core/sitegeo.ts
var STRIP_W = { sidewalk: 2, trees: 1.5, parking: 2.4, bike: 1.8, lane: 3.25, bus: 3.5, median: 2, drive: 3.6, buffer: 0.9, turn: 3.3 };
var PARK = { parallel: { w: 2.4, step: 6, name: "Parallel" }, angle: { w: 5, step: 3.7, name: "Angled 45\xB0" }, perp: { w: 5.5, step: 2.6, name: "Straight in (90\xB0)" } };
var S_ = (kind, dir, w = STRIP_W[kind]) => dir ? { kind, w, dir } : { kind, w };
var PRESETS = {
  local: { name: "Local street (2 lanes)", strips: [S_("sidewalk"), S_("lane", -1, 3), S_("lane", 1, 3), S_("sidewalk")] },
  parking: { name: "With parking both sides", strips: [S_("sidewalk"), S_("parking"), S_("lane", -1), S_("lane", 1), S_("parking"), S_("sidewalk")] },
  bike: { name: "With bike lanes", strips: [S_("sidewalk"), S_("bike", -1), S_("lane", -1), S_("lane", 1), S_("bike", 1), S_("sidewalk")] },
  oneway: { name: "One-way with parking", strips: [S_("sidewalk"), S_("parking"), S_("lane", 1), S_("lane", 1), S_("sidewalk")] },
  boulevard: { name: "Boulevard (trees, parking, median)", strips: [S_("sidewalk", void 0, 2.5), S_("trees"), S_("parking"), S_("lane", -1), S_("lane", -1), S_("median", void 0, 3), S_("lane", 1), S_("lane", 1), S_("parking"), S_("trees"), S_("sidewalk", void 0, 2.5)] },
  // from osm2streets' lane types (Apache 2.0; Adel 2026-12-02: "learn from it, don't replace"): a painted buffer between bike and
  // car lanes (NACTO buffered bike lanes, ≥ 0.45 m, here 0.9 m), a two-way centre left-turn lane (MUTCD 3B.03), 45° parking
  protected: { name: "Buffered bike lanes", strips: [S_("sidewalk", void 0, 2.5), S_("bike", -1), S_("buffer"), S_("lane", -1, 3), S_("lane", 1, 3), S_("buffer"), S_("bike", 1), S_("sidewalk", void 0, 2.5)] },
  centreturn: { name: "Centre turn lane", strips: [S_("sidewalk"), S_("lane", -1), S_("turn"), S_("lane", 1), S_("sidewalk")] },
  angled: { name: "Angled parking both sides", strips: [S_("sidewalk"), { kind: "parking", w: 5, park: "angle" }, S_("lane", -1), S_("lane", 1), { kind: "parking", w: 5, park: "angle" }, S_("sidewalk")] },
  // inside the lot or behind it (Adel 2026-12-02: "the alley ways inside the lot"): one paved surface, no lane lines; where it
  // meets a street it crosses the sidewalk as a driveway apron (a curb cut), not a junction (NACTO: alleys and driveways)
  alley: { name: "Alley (6 m, shared)", strips: [S_("drive", void 0, 6)] },
  driveway: { name: "Driveway (3.6 m)", strips: [S_("drive")] }
};
var STREET0 = { strips: PRESETS.local.strips };
function hasRealTrees(m2, w) {
  const C = centreline(w), h = rowWidth(w) / 2 + 1;
  return (m2.trees || []).some((t) => C.some((b, i) => {
    if (!i) return false;
    const a = C[i - 1], dx = b[0] - a[0], dy = b[1] - a[1], k = Math.max(0, Math.min(1, ((t[0] - a[0]) * dx + (t[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(t[0] - a[0] - k * dx, t[1] - a[1] - k * dy) <= h;
  }));
}
var rowWidth = (s) => s.strips.reduce((t, x) => t + x.w, 0);
var halfRow = (s) => rowWidth(s) / 2;
var sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
var add = (a, b) => [a[0] + b[0], a[1] + b[1]];
var mul = (a, k) => [a[0] * k, a[1] * k];
var len = (a) => Math.hypot(a[0], a[1]);
var unit = (a) => mul(a, 1 / (len(a) || 1));
var signedArea = (pts) => pts.reduce((s, p, i) => {
  const q = pts[(i + 1) % pts.length];
  return s + p[0] * q[1] - q[0] * p[1];
}, 0) / 2;
function meet(a, u, b, v) {
  const d = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(d) < 1e-9) return null;
  const w = sub(b, a), s = (w[0] * v[1] - w[1] * v[0]) / d;
  return add(a, mul(u, s));
}
function segDist(p, a, b) {
  const d = sub(b, a), L2 = d[0] * d[0] + d[1] * d[1] || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L2));
  return len(sub(p, add(a, mul(d, t))));
}
function sides(m2) {
  const pts = m2.verts.map((v) => [v[1], v[2]]), ccw = signedArea(pts) > 0;
  return m2.verts.map((v, i) => {
    const a = [v[1], v[2]], w = m2.verts[(i + 1) % m2.verts.length], b = [w[1], w[2]], t = unit(sub(b, a)), out2 = ccw ? [t[1], -t[0]] : [-t[1], t[0]];
    return { name: v[0], a, b, t, out: out2, L: len(sub(b, a)) };
  });
}
function streetSides(m2) {
  const out2 = /* @__PURE__ */ new Set();
  for (const s of sides(m2)) for (const w of m2.ways) {
    const C = centreline(w);
    if (C.length < 2) continue;
    const near = [0.25, 0.5, 0.75].filter((f) => {
      const p = add(s.a, mul(s.t, s.L * f));
      let d = Infinity;
      for (let i = 1; i < C.length; i++) d = Math.min(d, segDist(p, C[i - 1], C[i]));
      return d <= halfRow(w) + 1.5;
    });
    if (near.length >= 2) out2.add(s.name);
  }
  return out2;
}
var setbackOf = (m2, e, neighbour = 2, st) => m2.setbacks[e] ?? ((st || streetSides(m2)).has(e) ? 0 : neighbour);
function offsetPolygon(m2, dist) {
  const S = sides(m2), lines = S.map((s) => ({ p: add(s.a, mul(s.out, -dist(s.name))), t: s.t }));
  return lines.map((l, i) => {
    const k = lines[(i - 1 + lines.length) % lines.length];
    return meet(k.p, k.t, l.p, l.t) || l.p;
  });
}
function buildable(m2, neighbour = 2) {
  const st = streetSides(m2);
  return offsetPolygon(m2, (n2) => setbackOf(m2, n2, neighbour, st));
}
function arcPts(a, b, bulge, n2 = 16) {
  if (!bulge) return [a, b];
  const th = 4 * Math.atan(bulge), c = len(sub(b, a)), r2 = c / (2 * Math.sin(th / 2)), mid = mul(add(a, b), 0.5), nrm = unit([-(b[1] - a[1]), b[0] - a[0]]);
  const h = r2 * Math.cos(th / 2), O = add(mid, mul(nrm, h)), a0 = Math.atan2(a[1] - O[1], a[0] - O[0]), R = Math.abs(r2), out2 = [];
  for (let i = 0; i <= n2; i++) {
    const t = a0 + th * i / n2;
    out2.push([O[0] + R * Math.cos(t) * Math.sign(r2) * Math.sign(r2), O[1] + R * Math.sin(t)]);
  }
  out2[0] = a;
  out2[n2] = b;
  return out2;
}
function centreline(w) {
  const out2 = [];
  for (let i = 1; i < w.pts.length; i++) {
    const seg = arcPts(w.pts[i - 1], w.pts[i], w.bulge[i - 1] || 0);
    out2.push(...i > 1 ? seg.slice(1) : seg);
  }
  return out2;
}
function offsetLine(pts, d) {
  const n2 = pts.length;
  if (n2 < 2) return pts;
  const nrm = (i) => {
    const t = unit(sub(pts[i + 1], pts[i]));
    return [-t[1], t[0]];
  };
  return pts.map((p, i) => {
    if (i === 0) return add(p, mul(nrm(0), d));
    if (i === n2 - 1) return add(p, mul(nrm(n2 - 2), d));
    const a = nrm(i - 1), b = nrm(i), m2 = unit(add(a, b)), k = 1 / Math.max(0.3, m2[0] * a[0] + m2[1] * a[1]);
    return add(p, mul(m2, d * k));
  });
}
function along(L, step, from = step / 2) {
  const out2 = [];
  let need = from;
  for (let i = 1; i < L.length; i++) {
    const a = L[i - 1], b = L[i], d = len(sub(b, a)), t = unit(sub(b, a));
    let at = need;
    while (at <= d + 1e-9) {
      out2.push({ p: add(a, mul(t, at)), t });
      at += step;
    }
    need = at - d;
  }
  return out2;
}
var ribbon = (C, d0, d1) => [...offsetLine(C, d0), ...offsetLine(C, d1).reverse()];
var MOVING = ["lane", "bus", "bike"];
var polyLen = (L) => L.reduce((t, q, i) => i ? t + len(sub(q, L[i - 1])) : 0, 0);
function slicePoly(L, a, b) {
  if (L.length < 2 || b <= a) return [];
  const T = polyLen(L), d0 = unit(sub(L[1], L[0])), d1 = unit(sub(L[L.length - 1], L[L.length - 2]));
  const at = (s) => {
    if (s <= 0) return add(L[0], mul(d0, s));
    if (s >= T) return add(L[L.length - 1], mul(d1, s - T));
    let acc2 = 0;
    for (let i = 1; i < L.length; i++) {
      const l = len(sub(L[i], L[i - 1]));
      if (acc2 + l >= s) return add(L[i - 1], mul(unit(sub(L[i], L[i - 1])), s - acc2));
      acc2 += l;
    }
    return L[L.length - 1];
  };
  const out2 = [at(a)];
  let acc = 0;
  for (let i = 1; i < L.length - 1; i++) {
    acc += len(sub(L[i], L[i - 1]));
    if (acc > a + 1e-9 && acc < b - 1e-9) out2.push(L[i]);
  }
  out2.push(at(b));
  return out2;
}
var CROSS_CLEAR = 4;
var DRIVE_FLARE = 1.5;
var DRIVE_CLEAR = 1.5;
function driveways(m2, extra = []) {
  const out2 = /* @__PURE__ */ new Map();
  const ins = [...(m2.parking || []).filter((l) => l.entry).map((l) => ({ at: l.entry, w: l.twoWay === false ? 3.5 : 6 })), ...extra];
  for (const e of ins) {
    let best = null;
    for (const w of m2.ways) {
      const C = centreline(w);
      if (C.length < 2) continue;
      const W = rowWidth(w);
      let acc = 0;
      for (let i = 1; i < C.length; i++) {
        const a = C[i - 1], b = C[i], v = sub(b, a), L = len(v);
        if (L < 1e-9) continue;
        const t = Math.max(0, Math.min(1, ((e.at[0] - a[0]) * v[0] + (e.at[1] - a[1]) * v[1]) / (L * L))), q = add(a, mul(v, t)), dd = len(sub(e.at, q));
        const side = v[0] * (e.at[1] - a[1]) - v[1] * (e.at[0] - a[0]);
        if (dd <= W / 2 + 4 && (!best || dd < Math.abs(best.d))) best = { id: w.id, s: acc + t * L, d: side >= 0 ? dd : -dd, W };
        acc += L;
      }
    }
    if (!best) continue;
    const h = e.w / 2 + DRIVE_FLARE;
    const list = out2.get(best.id) || [];
    list.push({ a: best.s - h, b: best.s + h, top: best.d > 0 });
    out2.set(best.id, list);
  }
  return out2;
}
function spanMinus(sp, cuts, pad) {
  let parts = [sp];
  for (const c of cuts) {
    const a = c.a - pad, b = c.b + pad;
    parts = parts.flatMap((p) => {
      if (b <= p.a || a >= p.b) return [p];
      const r2 = [];
      if (a > p.a) r2.push({ a: p.a, b: a, ja: p.ja, ca: p.ca });
      if (b < p.b) r2.push({ a: b, b: p.b, jb: p.jb, cb: p.cb });
      return r2;
    });
  }
  return parts.filter((p) => p.b - p.a > 0.05);
}
function streetDraw(w, spans, cuts = []) {
  const C = centreline(w);
  if (C.length < 2 || !w.strips.length) return null;
  const W = rowWidth(w), out2 = { id: w.id, strips: [], lines: [], arrows: [], trees: [], stalls: [], label: C[Math.floor(C.length / 2)], edges: [offsetLine(C, W / 2), offsetLine(C, -W / 2)] };
  for (const sp of spans || [{ a: 0, b: polyLen(C) }]) {
    const Cs = slicePoly(C, sp.a, sp.b);
    if (Cs.length < 2) continue;
    const Cm = slicePoly(C, sp.a + (sp.ja ? sp.ca ?? CROSS_CLEAR : 0), sp.b - (sp.jb ? sp.cb ?? CROSS_CLEAR : 0));
    let top = W / 2;
    const LANES = ["lane", "bus", "turn", "drive"], n2 = w.strips.length;
    const firstLane = w.strips.findIndex((x) => LANES.includes(x.kind)), lastLane = n2 - 1 - [...w.strips].reverse().findIndex((x) => LANES.includes(x.kind));
    const cutsOf = (i) => cuts.filter((c) => c.b > sp.a && c.a < sp.b && (c.alley ? ["sidewalk", "trees", "parking"].includes(w.strips[i].kind) : true) && (w.strips[i].kind === "median" || (c.top ? firstLane < 0 || i < firstLane : firstLane < 0 || i > lastLane)));
    const here = cuts.filter((c) => c.b > sp.a && c.a < sp.b);
    for (const c of here) {
      const Q = slicePoly(C, Math.max(sp.a, c.a - DRIVE_CLEAR), Math.min(sp.b, c.b + DRIVE_CLEAR));
      if (Q.length >= 2) (out2.clear ||= []).push(ribbon(Q, W / 2, -W / 2));
    }
    w.strips.forEach((x, i) => {
      const d0 = top, d1 = top - x.w, mid = (d0 + d1) / 2;
      top = d1;
      const cx = cutsOf(i), alley = cx.filter((c) => c.alley), opened = x.kind === "trees" || x.kind === "median" || x.kind === "sidewalk" && alley.length > 0;
      const pieces = (pad) => cx.length ? spanMinus(sp, cx, pad) : [sp];
      for (const pc of opened ? spanMinus(sp, x.kind === "sidewalk" ? alley : cx, 0) : [sp]) {
        const Q = slicePoly(C, pc.a, pc.b);
        if (Q.length >= 2) out2.strips.push({ kind: x.bare ? "lane" : x.kind, poly: ribbon(Q, d0, d1), dir: x.dir });
      }
      for (const c of opened ? cx.filter((k) => !k.alley && x.kind !== "sidewalk") : []) {
        const Q = slicePoly(C, Math.max(sp.a, c.a), Math.min(sp.b, c.b));
        if (Q.length < 2) continue;
        if (x.kind === "median") out2.strips.push({ kind: "drive", poly: ribbon(Q, d0, d1) });
        else (out2.aprons ||= []).push(ribbon(Q, d0, d1));
      }
      if (x.kind === "bike") for (const c of cx) {
        const a0 = Math.max(sp.a, c.a + DRIVE_FLARE), b0 = Math.min(sp.b, c.b - DRIVE_FLARE);
        for (let t = a0; t < b0 - 0.1; t += 1.2) {
          const Q = slicePoly(C, t, Math.min(b0, t + 0.6));
          if (Q.length >= 2) (out2.greens ||= []).push(ribbon(Q, d0 - 0.05, d1 + 0.05));
        }
      }
      for (const pc of pieces(x.kind === "trees" || x.kind === "parking" ? DRIVE_CLEAR : 0)) {
        const Cm2 = slicePoly(C, pc.a + (pc.ja ? pc.ca ?? CROSS_CLEAR : 0), pc.b - (pc.jb ? pc.cb ?? CROSS_CLEAR : 0));
        if (Cm2.length >= 2) {
          const L = offsetLine(Cm2, mid);
          if (MOVING.includes(x.kind)) for (const q of along(L, x.kind === "bike" ? 12 : 18)) out2.arrows.push({ at: q.p, dir: mul(q.t, x.dir || 1), kind: x.kind });
          if (x.kind === "trees") out2.trees.push(...along(L, 7).map((q) => q.p));
          if (x.kind === "parking") {
            const ps = PARK[x.park || "parallel"];
            const qs = along(L, ps.step, 0);
            for (const q of qs) {
              const n3 = [-q.t[1], q.t[0]], k = x.park === "angle" ? x.w : 0;
              out2.stalls.push([add(add(q.p, mul(n3, x.w / 2)), mul(q.t, -k / 2)), add(add(q.p, mul(n3, -x.w / 2)), mul(q.t, k / 2))]);
            }
            for (let i2 = 1; i2 < qs.length; i2++) (out2.bays ||= []).push({ at: mul(add(qs[i2 - 1].p, qs[i2].p), 0.5), t: qs[i2].t, park: x.park || "parallel" });
          }
          if (x.kind === "buffer") for (const q of along(L, 3, 0)) {
            const n3 = [-q.t[1], q.t[0]];
            out2.stalls.push([add(add(q.p, mul(n3, x.w / 2)), mul(q.t, -x.w / 2)), add(add(q.p, mul(n3, -x.w / 2)), mul(q.t, x.w / 2))]);
          }
        }
      }
      const y = w.strips[i + 1];
      if (!y || x.bare || y.bare) return;
      const lx = [...cx, ...cutsOf(i + 1).filter((c) => !cx.includes(c))];
      for (const pc of lx.length ? spanMinus(sp, lx, 0) : [sp]) {
        const Cs2 = slicePoly(C, pc.a, pc.b), Cm2 = slicePoly(C, pc.a + (pc.ja ? pc.ca ?? CROSS_CLEAR : 0), pc.b - (pc.jb ? pc.cb ?? CROSS_CLEAR : 0));
        if (Cs2.length < 2) continue;
        const both = MOVING.includes(x.kind) && MOVING.includes(y.kind), road = (k) => !["sidewalk", "trees"].includes(k);
        const Lm = Cm2.length >= 2 ? offsetLine(Cm2, d1) : null;
        if (x.kind === "turn" || y.kind === "turn") {
          if (Lm && Cm2.length >= 2) {
            const sg = x.kind === "turn" ? 1 : -1;
            out2.lines.push({ pts: offsetLine(Cm2, d1 - sg * 0.15), style: "centre" }, { pts: offsetLine(Cm2, d1 + sg * 0.15), style: "ydash" });
          }
          continue;
        }
        if (x.kind === "buffer" || y.kind === "buffer") {
          if (road(x.kind) && road(y.kind)) {
            if (Lm) out2.lines.push({ pts: Lm, style: "solid" });
            continue;
          }
        }
        if (both && x.kind === y.kind && x.dir === y.dir) {
          if (Lm) out2.lines.push({ pts: Lm, style: "dash" });
        } else if (both && x.dir !== y.dir) {
          if (Lm) out2.lines.push({ pts: Lm, style: "centre" });
        } else if (road(x.kind) !== road(y.kind)) out2.lines.push({ pts: offsetLine(Cs2, d1), style: "curb" });
        else if (both || x.kind === "parking" || y.kind === "parking") {
          if (Lm) out2.lines.push({ pts: Lm, style: "solid" });
        }
      }
    });
  }
  return out2;
}

// ../adel-office/CAD/markup/src/core/ramps.ts
var CURB_H = 0.15;
var RAMP_W = 1.5;
var RAMP_D = CURB_H * 12;
var RAMP_FLARE = CURB_H * 10;
var PASS = 1.22;
var rampPt = (r2, u, v) => [r2.at[0] + r2.along[0] * u + r2.up[0] * v, r2.at[1] + r2.along[1] * u + r2.up[1] * v];
var HALF = RAMP_W / 2;
var LINE = 0.3;
var OUT = 3;
var IN = 3;
var CORNER_D = 2.6;
var CORNER_MIN = 2;
function cornerRamp(curb, mid, back, da, db, ua, ub) {
  const u = [ua[0] + ub[0], ua[1] + ub[1]], ul = Math.hypot(u[0], u[1]) || 1, n2 = [u[0] / ul, u[1] / ul], room = (v) => ((back[0] - mid[0]) * v[0] + (back[1] - mid[1]) * v[1]) / Math.max(0.1, n2[0] * v[0] + n2[1] * v[1]);
  const d = Math.min(CORNER_D, Math.max(room(ua), room(ub)) - PASS);
  if (d < CORNER_MIN) return null;
  const at = (o, t, k) => [o[0] + t[0] * k, o[1] + t[1] * k], C = at(mid, n2, d), dt = (a, b) => a[0] * b[0] + a[1] * b[1];
  const foot = (p, up) => {
    let best = null, q = null;
    for (let i = 1; i < curb.length; i++) {
      const a = curb[i - 1], e = [curb[i][0] - a[0], curb[i][1] - a[1]], det = -up[0] * -e[1] + up[1] * -e[0];
      if (Math.abs(det) < 1e-9) continue;
      const wv = [a[0] - p[0], a[1] - p[1]], s = (wv[0] * -e[1] + wv[1] * e[0]) / det, t = (-up[0] * wv[1] + up[1] * wv[0]) / det;
      if (s > 0 && t >= -1e-6 && t <= 1 + 1e-6 && (best === null || s < best)) {
        best = s;
        q = at(p, up, -s);
      }
    }
    return q;
  };
  const set = (da2, up) => {
    const t0 = [-n2[1], n2[0]], t = dt(t0, da2) > 0 ? t0 : [n2[1], -n2[0]], so = LINE / dt(t, da2), si = LINE / dt(n2, da2);
    if (!(so > 0 && si > 0 && so < 1 && si < 1) || d - IN * si < 0.5) return null;
    const tops = [...Array.from({ length: OUT }, (_, i) => at(C, t, so * (OUT - i))), C, ...Array.from({ length: IN }, (_, i) => at(C, n2, -si * (i + 1)))], out2 = tops.map((p) => {
      const f = foot(p, up);
      return f && [f, p];
    });
    return out2.every((x) => x) ? out2 : null;
  };
  const A = set(da, ua), B = set(db, ub);
  if (!A || !B) return null;
  const nearest = (p) => curb.reduce((b, q, i) => Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(curb[b][0] - p[0], curb[b][1] - p[1]) ? i : b, 0), [i0, i1] = [nearest(A[0][0]), nearest(B[0][0])], run = i0 <= i1 ? curb.slice(i0 + 1, i1) : curb.slice(i1 + 1, i0).reverse(), ends = [A[0][1], B[0][1]];
  return { at: mid, along: da, up: n2, d, foot: [[0, 0]], corner: { shape: [A[0][0], ...run, B[0][0], ends[1], ends[0]], lines: [...A, ...B, ends], back: ends, edges: [A[0], B[0]], rise: LINE * (OUT + IN) } };
}
function rampOn(s, curb, pt, along2, up, back, mine) {
  const e = curb(s);
  if (e === null) return null;
  const near = (u) => curb(s + u);
  const ends = [near(-HALF), near(HALF)];
  if (ends.some((x) => x === null)) return null;
  const top = Math.min(Math.max(e, ...ends) + RAMP_D, back - PASS);
  if (top - Math.max(e, ...ends) < 0.9) return null;
  const flare = (k) => {
    for (let f = RAMP_FLARE; f > 0.05; f -= 0.1) {
      const c = near(k * (HALF + f));
      if (c !== null && c < top && mine(pt(s + k * (HALF + f), c))) return f;
    }
    return 0;
  };
  const u0 = -HALF - flare(-1), u1 = HALF + flare(1), us = [.../* @__PURE__ */ new Set([u0, -HALF, 0, HALF, u1, ...Array.from({ length: 23 }, (_, i) => u0 + (u1 - u0) * (i + 1) / 24)])].sort((a, b) => a - b);
  return { at: pt(s, e), along: along2, up, d: top - e, foot: us.map((u) => [u, (near(u) ?? e) - e]) };
}

// ../adel-office/CAD/markup/src/core/junction.ts
var CROSS_W = 3;
var CROSS_BACK = 1.5;
var CROSS_OPEN = 1.6;
var CURB_R = 5;
var JOIN_GAP = 4;
var JOIN_REACH = 6;
var sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
var add2 = (a, b) => [a[0] + b[0], a[1] + b[1]];
var mul2 = (a, k) => [a[0] * k, a[1] * k];
var len2 = (a) => Math.hypot(a[0], a[1]);
var unit2 = (a) => mul2(a, 1 / (len2(a) || 1));
var dot = (a, b) => a[0] * b[0] + a[1] * b[1];
var left = (d) => [-d[1], d[0]];
var rowW = (w) => w.strips.reduce((t, x) => t + x.w, 0);
function cross(p, u, q, v) {
  const d = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(d) < 1e-9) return null;
  const w = sub2(q, p), s = (w[0] * v[1] - w[1] * v[0]) / d;
  return add2(p, mul2(u, s));
}
var SIDE = ["sidewalk", "trees"];
var isDrive = (w) => {
  const r2 = w.strips.filter((x) => !SIDE.includes(x.kind));
  return r2.length > 0 && r2.every((x) => x.kind === "drive");
};
function curbs(w) {
  const W = w.strips.reduce((t, x) => t + x.w, 0);
  let i = 0, a = 0, b = 0;
  while (i < w.strips.length && SIDE.includes(w.strips[i].kind)) a += w.strips[i++].w;
  if (i === w.strips.length) return null;
  let j = w.strips.length - 1;
  while (j >= 0 && SIDE.includes(w.strips[j].kind)) b += w.strips[j--].w;
  return { l: W / 2 - a, r: W / 2 - b };
}
var MOVE = ["lane", "bus", "bike"];
function controlOf(arms) {
  const lanes = (a) => a.lanes.filter((x) => x.kind !== "bike" && x.inbound).length;
  if (arms.length >= 3 && Math.max(...arms.map(lanes)) >= 2) return "signals";
  return arms.length >= 3 ? "stop" : "none";
}
function pointAt(C, s) {
  const T = polyLen(C);
  const q = slicePoly(C, Math.min(s, T) - 0.01, Math.max(s, 0) + 0.01);
  const sl = slicePoly(C, s - 0.01, s + 0.01);
  return { p: sl.length ? mul2(add2(sl[0], sl[sl.length - 1]), 0.5) : C[0], d: unit2(sub2(q[q.length - 1], q[0])) };
}
function hits(A, B) {
  const out2 = [];
  let accA = 0;
  for (let i = 1; i < A.length; i++) {
    const a = A[i - 1], u = sub2(A[i], a), la = len2(u);
    let accB = 0;
    for (let j = 1; j < B.length; j++) {
      const b = B[j - 1], v = sub2(B[j], b), lb = len2(v), d = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(d) > 1e-9) {
        const w = sub2(b, a), s = (w[0] * v[1] - w[1] * v[0]) / d, t = (w[0] * u[1] - w[1] * u[0]) / d;
        if (s >= -1e-9 && s <= 1 + 1e-9 && t >= -1e-9 && t <= 1 + 1e-9) out2.push({ p: add2(a, mul2(u, s)), sa: accA + s * la, sb: accB + t * lb });
      }
      accB += lb;
    }
    accA += la;
  }
  return out2;
}
function distTo(L, p) {
  let d = Infinity;
  for (let i = 1; i < L.length; i++) {
    const a = L[i - 1], u = sub2(L[i], a), t = Math.max(0, Math.min(1, dot(sub2(p, a), u) / (dot(u, u) || 1)));
    d = Math.min(d, len2(sub2(p, add2(a, mul2(u, t)))));
  }
  return d;
}
var extend = (C, e) => slicePoly(C, -e, polyLen(C) + e);
var ALLEY_W = 5;
var ALLEY_R = 1.6;
var WALK_CLEAR = 1.8;
var alleyCuts = (aprons, street) => aprons.filter((a) => a.open && a.street === street).map((a) => a.open.cut);
function junctions(m2) {
  const W = m2.ways.filter((w) => w.pts.length >= 2 && curbs(w)), C = new Map(W.map((w) => [w.id, centreline(w)]));
  const meets = [], aprons = [], driveCuts = [];
  const tapers = [], paired = /* @__PURE__ */ new Set(), taperCuts = [];
  const ends = (w) => {
    const Cw = C.get(w.id), L = polyLen(Cw);
    return [{ p: Cw[0], out: mul2(pointAt(Cw, 0).d, -1), first: true, L }, { p: Cw[Cw.length - 1], out: pointAt(Cw, L).d, first: false, L }];
  };
  for (let i = 0; i < W.length; i++) for (let j = i + 1; j < W.length; j++) {
    const a = W[i], b = W[j];
    if (isDrive(a) || isDrive(b)) continue;
    for (const ea of ends(a)) for (const eb of ends(b)) {
      if (paired.has(a.id + "|" + b.id) || len2(sub2(ea.p, eb.p)) > JOIN_GAP || dot(ea.out, eb.out) > -Math.cos(12 * Math.PI / 180)) continue;
      paired.add(a.id + "|" + b.id);
      if (W.some((c) => c !== a && c !== b && !isDrive(c) && distTo(C.get(c.id), ea.p) < JOIN_GAP)) continue;
      const [wd, nw, ew, en] = rowW(a) >= rowW(b) ? [a, b, ea, eb] : [b, a, eb, ea], u = ew.out, nu = left(u);
      const side = (w, e, along2) => {
        const cb = curbs(w), fl = along2 === e.first;
        return { l: fl ? cb.l : cb.r, r: fl ? cb.r : cb.l, h: halfRow(w) };
      };
      const W0 = side(wd, ew, false), N0 = side(nw, en, true), off2 = dot(sub2(en.p, ew.p), nu);
      const shift = Math.max(Math.abs(off2 + N0.l - W0.l), Math.abs(off2 - N0.r + W0.r)), T = shift < 0.05 ? 0 : Math.min(60, Math.max(6, shift * 10, 0));
      const P0 = ew.p, P1 = add2(en.p, mul2(u, Math.min(T, en.L - 1))), at = (P, o) => add2(P, mul2(nu, o)), o1 = (x) => x;
      const road = [at(P0, -W0.r), at(P0, W0.l), at(P1, o1(N0.l)), at(P1, -N0.r)];
      const walks = [[at(P0, W0.l), at(P0, W0.h), at(P1, N0.h), at(P1, N0.l)], [at(P0, -W0.r), at(P0, -W0.h), at(P1, -N0.h), at(P1, -N0.r)]];
      const merges = [];
      const goes = (w, e, along2) => {
        const fl = along2 === e.first;
        return w.strips.filter((x) => (x.kind === "lane" || x.kind === "bus") && (x.dir || 1) === (fl ? 1 : -1)).length;
      };
      if (goes(wd, ew, false) > goes(nw, en, true)) {
        let top = rowW(wd) / 2, best = null;
        const fl = !ew.first;
        for (const x of wd.strips) {
          const d0 = top, d1 = top - x.w;
          top = d1;
          if ((x.kind === "lane" || x.kind === "bus") && (x.dir || 1) === (fl ? 1 : -1)) {
            const o = fl ? (d0 + d1) / 2 : -(d0 + d1) / 2;
            if (best === null || o < best) best = o;
          }
        }
        if (best !== null) {
          for (const k of [15, 35]) if (k < ew.L - 2) merges.push({ at: at(add2(P0, mul2(u, -k)), best), dir: u, side: 1 });
        }
      }
      tapers.push({ a: wd.id, b: nw.id, road, walks, curbs: [[at(P0, W0.l), at(P1, N0.l)], [at(P0, -W0.r), at(P1, -N0.r)]], merges });
      if (T > 0) taperCuts.push(en.first ? { id: nw.id, s: 0, back: null, fwd: Math.min(T, en.L - 1) } : { id: nw.id, s: en.L, back: Math.min(T, en.L - 1), fwd: null });
    }
  }
  for (let i = 0; i < W.length; i++) for (let j = i + 1; j < W.length; j++) {
    if (paired.has(W[i].id + "|" + W[j].id)) continue;
    const a = W[i], b = W[j], ea = halfRow(a) + halfRow(b) + JOIN_GAP, eb = ea;
    if (isDrive(a) && isDrive(b) && ends(a).some((x) => ends(b).some((y) => len2(sub2(x.p, y.p)) <= JOIN_GAP && dot(x.out, y.out) < -Math.cos(12 * Math.PI / 180)))) continue;
    for (const h of hits(extend(C.get(a.id), ea), extend(C.get(b.id), eb))) {
      const sa = h.sa - ea, sb = h.sb - eb;
      if (isDrive(a) !== isDrive(b)) {
        const [dv, mn, sd, sm] = isDrive(a) ? [a, b, sa, sb] : [b, a, sb, sa], Cd = C.get(dv.id), Ld = polyLen(Cd), fromEnd = sd > Ld / 2;
        if (sm < -0.5 || sm > polyLen(C.get(mn.id)) + 0.5) continue;
        const v = mul2(pointAt(Cd, sd).d, fromEnd ? -1 : 1), n2 = left(pointAt(C.get(mn.id), sm).d), k = dot(v, n2), side = Math.sign(k) || 1, cb = curbs(mn), sin = Math.max(0.3, Math.abs(k));
        const edge = halfRow(mn) / sin, curb = (side > 0 ? cb.l : cb.r) / sin, half = rowW(dv) / 2, wv = left(v), J = h.p, at = (s, o) => add2(add2(J, mul2(v, s)), mul2(wv, o));
        if (rowW(dv) >= ALLEY_W && edge - curb > 0.3) {
          const D = edge - curb, r0 = Math.max(0.5, Math.min(ALLEY_R, D - WALK_CLEAR)), arc = Array.from({ length: 9 }, (_, i2) => {
            const t = i2 * Math.PI / 16;
            return [curb + r0 * (1 - Math.sin(t)), r0 * (1 - Math.cos(t))];
          });
          const ret = (k2) => [at(edge, k2 * half), ...arc.map(([s, o]) => at(s, k2 * (half + o)))];
          const BAND = 0.5, s0 = edge - BAND, s1 = curb + 0.3, rows = Math.max(1, Math.round((s0 - s1) / 1.5)), panels = [], wide = (s) => half + (s >= curb + r0 ? 0 : r0 * (1 - Math.sqrt(Math.max(0, 1 - ((curb + r0 - s) / r0) ** 2))));
          for (let i2 = 0; i2 <= rows; i2++) {
            const s = s0 - (s0 - s1) * i2 / rows;
            panels.push([at(s, wide(s)), at(s, -wide(s))]);
          }
          for (let o = -half + 1.5; o < half - 0.5; o += 1.5) panels.push([at(s0, o), at(s1, o)]);
          const down = (k2) => ({ at: at(curb + D / 2, k2 * half), along: mul2(v, -1), up: mul2(wv, k2), d: RAMP_D, half: D / 2, foot: [[-D / 2, 0], ...arc.map(([s, o]) => [D / 2 - (s - curb), o])] });
          const l = ret(1), r2 = ret(-1), h2 = (half + r0) / sin;
          aprons.push({ street: mn.id, drive: dv.id, poly: [...l, ...[...r2].reverse()], lip: [l[l.length - 1], r2[r2.length - 1]], open: { curbs: [l.slice(1), r2.slice(1)], corners: [[...l, at(edge, half + r0)], [...r2, at(edge, -half - r0)]], cut: { a: sm - h2, b: sm + h2, top: side > 0, alley: true }, joints: panels, band: [at(edge, half), at(s0, half), at(s0, -half), at(edge, -half)], ramps: [down(1), down(-1)] } });
        } else aprons.push({ street: mn.id, drive: dv.id, poly: [at(edge, half), at(curb, half + 0.9), at(curb, -half - 0.9), at(edge, -half)], lip: [at(curb, half + 0.9), at(curb, -half - 0.9)] });
        driveCuts.push(fromEnd ? { id: dv.id, s: sd, back: edge, fwd: null } : { id: dv.id, s: sd, back: null, fwd: edge });
        continue;
      }
      let M = meets.find((x) => len2(sub2(x.at, h.p)) < 1.5);
      if (!M) {
        M = { at: h.p, s: /* @__PURE__ */ new Map() };
        meets.push(M);
      }
      if (!M.s.has(a.id)) M.s.set(a.id, sa);
      if (!M.s.has(b.id)) M.s.set(b.id, sb);
    }
  }
  const list = [], cuts = /* @__PURE__ */ new Map();
  for (const M of meets) {
    const arms = [];
    for (const [id, s] of M.s) {
      const w = W.find((x) => x.id === id), Cw = C.get(id), L = polyLen(Cw), cb = curbs(w), half = halfRow(w);
      const others = [...M.s.keys()].filter((k) => k !== id).map((k) => halfRow(W.find((x) => x.id === k))), stub = Math.max(...others) + JOIN_REACH, d = pointAt(Cw, s).d, R = w.curb ?? (isDrive(w) ? 1.5 : CURB_R);
      const lanes = (fwd) => {
        const o = [];
        let top = rowW(w) / 2;
        for (const x of w.strips) {
          const d0 = top, d1 = top - x.w;
          top = d1;
          if (MOVE.includes(x.kind)) o.push({ o0: fwd ? d1 : -d0, o1: fwd ? d0 : -d1, kind: x.kind, inbound: (x.dir || 1) === (fwd ? -1 : 1) });
        }
        return o;
      };
      const meds = (fwd) => {
        const o = [];
        let top = rowW(w) / 2;
        for (const x of w.strips) {
          const d0 = top, d1 = top - x.w;
          top = d1;
          if (x.kind === "median" && !x.bare) o.push({ o0: fwd ? d1 : -d0, o1: fwd ? d0 : -d1 });
        }
        return o;
      };
      if (s > stub) arms.push({ street: id, d: mul2(d, -1), fwd: false, s, l: cb.r, r: cb.l, half, t: 0, x: 0, R, lanes: lanes(false), meds: meds(false), reach: s });
      if (L - s > stub) arms.push({ street: id, d, fwd: true, s, l: cb.l, r: cb.r, half, t: 0, x: 0, R, lanes: lanes(true), meds: meds(true), reach: L - s });
    }
    if (arms.length < 2 || new Set(arms.map((x) => x.street)).size < 2) continue;
    arms.sort((x, y) => Math.atan2(x.d[1], x.d[0]) - Math.atan2(y.d[1], y.d[0]));
    const J = M.at, n2 = arms.length, corners = [];
    const ids = [...new Set(arms.map((x) => x.street))].sort(), auto = controlOf(arms);
    let control = auto;
    for (const a of ids) for (const b of ids) {
      const c = W.find((x) => x.id === a)?.cross?.[b];
      if (a !== b && c) control = c;
    }
    let xw = "zebra";
    for (const a of ids) for (const b of ids) {
      const c = W.find((x) => x.id === a)?.walk?.[b];
      if (a !== b && c) xw = c;
    }
    const Ro = control === "roundabout" ? Math.min(20, Math.max(11, Math.max(...arms.map((a) => Math.max(a.l, a.r))) + 7.5)) : 0;
    const raw = [];
    const onCircle = (A, side) => Math.sqrt(Math.max(0, Ro * Ro - side * side));
    for (let k = 0; k < n2; k++) {
      const A = arms[k], B = arms[(k + 1) % n2], na = left(A.d), nb = left(B.d);
      if (Ro) {
        const Ta2 = add2(add2(J, mul2(A.d, onCircle(A, A.l))), mul2(na, A.l)), Tb2 = add2(add2(J, mul2(B.d, onCircle(B, B.r))), mul2(nb, -B.r));
        const a02 = Math.atan2(Ta2[1] - J[1], Ta2[0] - J[0]);
        let sw2 = Math.atan2(Tb2[1] - J[1], Tb2[0] - J[0]) - a02;
        while (sw2 <= 0) sw2 += 2 * Math.PI;
        const arc2 = [];
        const N = Math.max(6, Math.round(sw2 / 0.12));
        for (let i = 0; i <= N; i++) {
          const t = a02 + sw2 * i / N;
          arc2.push([J[0] + Ro * Math.cos(t), J[1] + Ro * Math.sin(t)]);
        }
        const Q2 = cross(add2(J, mul2(na, A.half)), A.d, add2(J, mul2(nb, -B.half)), B.d);
        raw.push({ kind: "round", ta: onCircle(A, A.l) + 2, tb: onCircle(B, B.r) + 2, arc: arc2, Q: Q2 && len2(sub2(Q2, J)) < Ro + 30 ? Q2 : null });
        continue;
      }
      let th = Math.atan2(B.d[1], B.d[0]) - Math.atan2(A.d[1], A.d[0]);
      if (th <= 0) th += 2 * Math.PI;
      const pa = add2(J, mul2(na, A.l)), pb = add2(J, mul2(nb, -B.r)), Q = cross(add2(J, mul2(na, A.half)), A.d, add2(J, mul2(nb, -B.half)), B.d);
      if (Math.abs(th - Math.PI) < 10 * Math.PI / 180) {
        raw.push({ kind: "straight", ta: 0, tb: 0, arc: [], Q: null });
        continue;
      }
      if (th > Math.PI) {
        const P0 = cross(pa, A.d, pb, B.d);
        raw.push({ kind: "sharp", ta: P0 ? dot(sub2(P0, J), A.d) : 0, tb: P0 ? dot(sub2(P0, J), B.d) : 0, arc: P0 ? [P0] : [], Q });
        continue;
      }
      const R = Math.max(A.R, B.R), O = cross(add2(pa, mul2(na, R)), A.d, add2(pb, mul2(nb, -R)), B.d);
      if (!O) {
        raw.push({ kind: "straight", ta: 0, tb: 0, arc: [], Q: null });
        continue;
      }
      const Ta = add2(O, mul2(na, -R)), Tb = add2(O, mul2(nb, R)), a0 = Math.atan2(Ta[1] - O[1], Ta[0] - O[0]);
      let sw = Math.atan2(Tb[1] - O[1], Tb[0] - O[0]) - a0;
      while (sw > Math.PI) sw -= 2 * Math.PI;
      while (sw < -Math.PI) sw += 2 * Math.PI;
      const arc = [];
      for (let i = 0; i <= 24; i++) {
        const t = a0 + sw * i / 24;
        arc.push([O[0] + R * Math.cos(t), O[1] + R * Math.sin(t)]);
      }
      raw.push({ kind: "round", ta: dot(sub2(Ta, J), A.d), tb: dot(sub2(Tb, J), B.d), arc, Q });
    }
    const curbAt = (A, side, s) => {
      const k = arms.indexOf(A), c = side > 0 ? raw[k] : raw[(k - 1 + n2) % n2], o0 = side > 0 ? A.l : A.r, t0 = side > 0 ? c.ta : c.tb;
      if (s >= t0) return o0;
      const L = c.arc.map((p) => [dot(sub2(p, J), A.d), dot(sub2(p, J), left(A.d)) * side]);
      let best = null;
      for (let i = 1; i < L.length; i++) {
        const [a, b] = [L[i - 1], L[i]];
        if ((a[0] - s) * (b[0] - s) > 0 || a[0] === b[0]) continue;
        const o = a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0]);
        if (best === null || o < best) best = o;
      }
      return best;
    };
    for (let k = 0; k < n2; k++) {
      const A = arms[k], before = raw[(k - 1 + n2) % n2], after = raw[k];
      const across = arms.filter((x) => Math.abs(left(x.d)[0] * A.d[0] + left(x.d)[1] * A.d[1]) > 0.26);
      const clear2 = Math.max(0, ...across.map((x) => Math.max(x.l, x.r) / Math.max(0.3, Math.abs(left(x.d)[0] * A.d[0] + left(x.d)[1] * A.d[1]))));
      A.t = Math.min(40, Math.max(clear2, after.ta, before.tb, 0));
      A.x = A.t + 0.5;
      if (Ro) continue;
      for (let s = clear2 + CROSS_BACK; s < A.t + 0.5; s += 0.25) if ([1, -1].every((k2) => {
        const e = curbAt(A, k2, s);
        return e !== null && e - (k2 > 0 ? A.l : A.r) <= CROSS_OPEN;
      })) {
        A.x = s;
        break;
      }
    }
    const mouth = (A, side) => add2(add2(J, mul2(A.d, A.t)), mul2(left(A.d), side));
    const road = [], crossings = [], ramps = [];
    const way2 = (A) => xw !== "none" && !isDrive(W.find((x) => x.id === A.street)), down = raw.map((c, k) => {
      const A = arms[k], B = arms[(k + 1) % n2], mid = c.arc[c.arc.length >> 1];
      if (Ro || !c.Q || !mid || A === B || !way2(A) || !way2(B) || Math.abs(dot(A.d, B.d)) > 0.5) return null;
      const far = (X, o, t) => [t + 5, t + 0.01].map((s) => add2(add2(J, mul2(X.d, s)), mul2(left(X.d), o)));
      return cornerRamp([...far(A, A.l, c.ta), ...c.arc, ...far(B, -B.r, c.tb).reverse()], mid, c.Q, A.d, B.d, left(A.d), mul2(left(B.d), -1));
    });
    for (const r2 of down) if (r2) ramps.push(r2);
    for (let k = 0; k < n2; k++) {
      const A = arms[k], B = arms[(k + 1) % n2], c = raw[k], La = mouth(A, A.l), Rb = mouth(B, -B.r), Ea = mouth(A, A.half), Eb = mouth(B, -B.half);
      road.push(mouth(A, -A.r), La);
      const curb = [La, ...c.arc, Rb];
      road.push(...c.arc);
      const walk = c.kind === "straight" ? [Ea, La, Rb, Eb] : [Ea, La, ...c.arc, Rb, Eb, ...c.Q ? [c.Q] : []];
      corners.push({ kind: c.kind, curb, walk });
      const nA = left(A.d), s0 = A.x, s1 = A.x + CROSS_W, drive = isDrive(W.find((x) => x.id === A.street)), eL = (s) => curbAt(A, 1, s) ?? A.l, eR = (s) => curbAt(A, -1, s) ?? A.r;
      const q2 = (s2, o) => add2(add2(J, mul2(A.d, s2)), mul2(nA, o));
      if (xw === "lines" && !drive) for (const [a0, a1] of [[s0, s0 + 0.3], [s1 - 0.3, s1]]) crossings.push([q2(a0, -eR(a0)), q2(a1, -eR(a1)), q2(a1, eL(a1)), q2(a0, eL(a0))]);
      if (xw !== "none" && !drive) for (const k2 of [1, -1]) {
        if (down[k2 > 0 ? arms.indexOf(A) : (arms.indexOf(A) - 1 + n2) % n2]) continue;
        const cn = k2 > 0 ? raw[arms.indexOf(A)] : raw[(arms.indexOf(A) - 1 + n2) % n2], mid = cn.arc[cn.arc.length >> 1], O = cn.Q && mid ? unit2(sub2(cn.Q, mid)) : null, sg = O ? Math.sign(O[0] * A.d[1] - O[1] * A.d[0]) : 0;
        const r2 = rampOn(s1 - 0.9, (x) => curbAt(A, k2, x), (x, o) => q2(x, o * k2), A.d, mul2(nA, k2), A.half, (p) => !O || !mid || (O[0] * (p[1] - mid[1]) - O[1] * (p[0] - mid[0])) * sg > 0.1);
        if (r2) ramps.push(r2);
      }
      if (xw === "zebra" && !drive) for (let o = -eR(s1) + 0.3; o + 0.6 <= eL(s1) - 0.2; o += 1.2) crossings.push([add2(add2(J, mul2(A.d, s0)), mul2(nA, o)), add2(add2(J, mul2(A.d, s1)), mul2(nA, o)), add2(add2(J, mul2(A.d, s1)), mul2(nA, o + 0.6)), add2(add2(J, mul2(A.d, s0)), mul2(nA, o + 0.6))]);
    }
    const stops = [], signals = [], arrows = [], yields = [], pockets = [];
    const minor = Math.min(...arms.map((a) => a.lanes.filter((x) => x.kind !== "bike").length));
    for (const A of arms) {
      const nA = left(A.d), sl = A.x + CROSS_W + 1.2, inb = A.lanes.filter((x) => x.inbound);
      if (control === "roundabout" && inb.length) {
        for (const x of inb) for (let o = x.o0 + 0.15; o + 0.6 <= x.o1 - 0.1; o += 0.9) {
          const b0 = add2(add2(J, mul2(A.d, sl)), mul2(nA, o)), b1 = add2(b0, mul2(nA, 0.6)), tip = add2(add2(J, mul2(A.d, sl - 0.9)), mul2(nA, o + 0.3));
          yields.push([b0, b1, tip]);
        }
      } else if (control !== "none" && inb.length) {
        const lo = Math.min(...inb.map((x) => x.o0)), hi = Math.max(...inb.map((x) => x.o1));
        stops.push([add2(add2(J, mul2(A.d, sl)), mul2(nA, lo)), add2(add2(J, mul2(A.d, sl)), mul2(nA, hi))]);
      }
      if (!inb.length) continue;
      const v = mul2(A.d, -1), cr = (a, b) => a[0] * b[1] - a[1] * b[0];
      const can = { l: arms.some((B) => B !== A && cr(v, B.d) > 0.35), s: arms.some((B) => B !== A && dot(v, B.d) > 0.8), r: arms.some((B) => B !== A && cr(v, B.d) < -0.35) };
      const cars = inb.filter((x) => x.kind !== "bike").sort((x, y) => x.o0 - y.o0), nl = cars.length;
      const md = nl && can.l && control !== "roundabout" ? A.meds.find((q) => Math.abs(q.o1 - cars[0].o0) < 0.05 && q.o1 - q.o0 >= 2.8) : void 0;
      let pocket = false;
      if (md) {
        const pw = Math.min(3.3, md.o1 - md.o0), e = md.o1, T = Math.round(pw * 8), S = Math.min(30, A.reach - sl - T - 5);
        if (S >= 12) {
          pocket = true;
          const q = (s2, o) => add2(add2(J, mul2(A.d, s2)), mul2(nA, o));
          pockets.push({ poly: [q(A.t, e), q(sl + S + T, e), q(sl + S, e - pw), q(A.t, e - pw)], line: [q(sl, e), q(sl + S, e)], arrow: { at: q(sl + 6, e - pw / 2), dir: v } });
          if (control !== "none" && stops.length) stops[stops.length - 1] = [q(sl, e - pw), stops[stops.length - 1][1]];
        }
      }
      if (control !== "roundabout") cars.forEach((x, i) => {
        let t = nl === 1 ? pocket ? ["s", "r"] : ["l", "s", "r"] : i === 0 ? pocket ? ["s"] : nl >= 3 ? ["l"] : ["l", "s"] : i === nl - 1 ? ["s", "r"] : ["s"];
        t = t.filter((k) => can[k]);
        if (!t.length) t = ["s", "l", "r"].filter((k) => can[k]).slice(0, 1);
        if (t.length) arrows.push({ at: add2(add2(J, mul2(A.d, sl + 6)), mul2(nA, (x.o0 + x.o1) / 2)), dir: v, turns: t });
      });
      const into = mul2(A.d, -1), rightSide = Math.min(...inb.map((x) => x.o0)) < 0 ? -1 : 1;
      if (control === "signals") {
        const far = arms.find((x) => x !== A && Math.abs(dot(x.d, A.d) + 1) < 0.3) || A;
        const nF = left(far.d);
        signals.push(far === A ? { at: add2(add2(J, mul2(A.d, A.t + 0.6)), mul2(nA, rightSide === 1 ? A.l + 0.8 : -A.r - 0.8)), face: into, kind: "signal" } : { at: add2(add2(J, mul2(far.d, far.t + 0.6)), mul2(nF, rightSide === -1 ? far.l + 0.8 : -far.r - 0.8)), face: into, kind: "signal" });
      } else if (control === "stop" && A.lanes.filter((x) => x.kind !== "bike").length === minor) signals.push({ at: add2(add2(J, mul2(A.d, sl + 0.3)), mul2(nA, rightSide === -1 ? -A.r - 0.6 : A.l + 0.6)), face: into, kind: "stop" });
    }
    const guides = [], bikes = [];
    if (control !== "roundabout") for (const A of arms) {
      const B = arms.find((x) => x !== A && dot(x.d, A.d) < -0.95);
      if (!B) continue;
      const q = (X, o, s2) => add2(add2(J, mul2(X.d, s2)), mul2(left(X.d), o));
      const bounds = (X, inb) => {
        const c = X.lanes.filter((x) => x.kind !== "bike" && x.inbound === inb).sort((x, y) => x.o0 - y.o0);
        const o = [];
        for (let i = 1; i < c.length; i++) if (Math.abs(c[i].o0 - c[i - 1].o1) < 0.05) o.push(c[i].o0);
        return o;
      };
      const outB = bounds(B, false);
      for (const o of bounds(A, true)) {
        const m22 = outB.reduce((b, x) => Math.abs(-x - o) < 1 && (b === null || Math.abs(-x - o) < Math.abs(-b - o)) ? x : b, null);
        if (m22 !== null) guides.push([q(A, o, A.t + 0.3), q(B, m22, B.t + 0.3)]);
      }
      for (const x of A.lanes.filter((x2) => x2.kind === "bike" && x2.inbound)) {
        const y = B.lanes.find((y2) => y2.kind === "bike" && !y2.inbound && Math.abs(-(y2.o0 + y2.o1) / 2 - (x.o0 + x.o1) / 2) < 1.5);
        if (!y) continue;
        const a0 = q(A, x.o0, A.t), a1 = q(A, x.o1, A.t), b0 = q(B, y.o1, B.t), b1 = q(B, y.o0, B.t), D = len2(sub2(b0, a0)), N = Math.max(1, Math.floor(D / 0.6));
        const at = (P0, P1, f) => add2(P0, mul2(sub2(P1, P0), f));
        for (let i = 0; i < N; i += 2) {
          const f0 = i / N, f1 = (i + 1) / N;
          bikes.push([at(a0, b0, f0), at(a1, b1, f0), at(a1, b1, f1), at(a0, b0, f1)]);
        }
      }
    }
    if (xw === "built") for (const L of [stops, signals, arrows, guides, bikes]) L.length = 0;
    list.push({ key: ids.join("+"), auto, at: J, arms, corners, road, crossings, control, stops, signals, arrows, yields, guides, bikes, pockets, walk: xw, ramps, ...Ro ? { island: { c: J, r: Math.max(2, Ro - 6), R: Ro } } : {} });
    for (const id of new Set(arms.map((x) => x.street))) {
      const past = (A) => Math.max(0, A.x + CROSS_W + 0.5 - A.t), back = arms.find((x) => x.street === id && !x.fwd), fwd = arms.find((x) => x.street === id && x.fwd);
      if (!cuts.has(id)) cuts.set(id, []);
      cuts.get(id).push({ s: M.s.get(id), back: back ? back.t : null, fwd: fwd ? fwd.t : null, ...back ? { cb: past(back) } : {}, ...fwd ? { ca: past(fwd) } : {} });
    }
  }
  for (const c of [...driveCuts, ...taperCuts]) {
    if (!cuts.has(c.id)) cuts.set(c.id, []);
    cuts.get(c.id).push({ s: c.s, back: c.back, fwd: c.fwd });
  }
  const spans = /* @__PURE__ */ new Map();
  for (const w of m2.ways) {
    const Cw = C.get(w.id);
    if (!Cw) continue;
    const L = polyLen(Cw), cs = (cuts.get(w.id) || []).sort((x, y) => x.s - y.s);
    const out2 = [];
    let a = 0, ja = false, ca, dead = false;
    for (const c of cs) {
      if (c.back !== null) {
        out2.push({ a, b: c.s - c.back, ja, jb: true, ...ca !== void 0 ? { ca } : {}, ...c.cb !== void 0 ? { cb: c.cb } : {} });
      } else if (c.s < L / 2) {
      } else {
        out2.push({ a, b: c.s - (c.fwd ?? 0), ja, jb: true, ...ca !== void 0 ? { ca } : {} });
        dead = true;
        break;
      }
      if (c.fwd !== null) {
        a = c.s + c.fwd;
        ja = true;
        ca = c.ca;
      } else {
        dead = true;
        break;
      }
    }
    if (!dead) out2.push({ a, b: L, ja, jb: false, ...ca !== void 0 ? { ca } : {} });
    spans.set(w.id, out2.filter((x) => x.b - x.a > 0.05));
  }
  return { list, spans, aprons, tapers };
}

// ../adel-office/CAD/markup/src/core/frontage.ts
var WALK_MIN = 1.8;
var ZONE = 1.7;
var ZONE_MIN = 0.9;
var CURB_TOP = 0.15;
var TREE_CLEAR = 3;
var POCKET = 2.6;
var OPEN = 0.9;
var SPACING = 9;
var ROW_REACH = 60;
var sub3 = (a, b) => [a[0] - b[0], a[1] - b[1]];
var dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
var len3 = (a) => Math.hypot(a[0], a[1]);
var median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
function rhythm(at, L) {
  const before = at.filter((u) => u < 0).map((u) => -u).sort((a2, b2) => a2 - b2), after = at.filter((u) => u > L).map((u) => u - L).sort((a2, b2) => a2 - b2);
  const read = (v) => {
    const d = v.slice(1).map((x, i) => x - v[i]).filter((x) => x >= 5 && x <= 15);
    return d.length ? { near: v[0], step: median(d.slice(0, 3)) } : null;
  };
  const a = read(before), b = read(after);
  if (a && (!b || a.near <= b.near)) {
    let u = a.step - a.near;
    while (u < 0) u += a.step;
    return { step: a.step, first: u, from: "the neighbours\u2019 row" };
  }
  if (b) {
    let u = L - (b.step - b.near);
    while (u > L) u -= b.step;
    return { step: b.step, first: u - Math.floor(u / b.step) * b.step, from: "the neighbours\u2019 row" };
  }
  return { step: SPACING, first: SPACING / 2, from: "the usual spacing" };
}
function frontage(m2, spec) {
  const out2 = { trees: [], strip: [], pave: [], passage: [], benches: [], hoops: [], sides: [] };
  if (m2.verts.length < 3) return out2;
  const J = junctions(m2), line = buildable(m2), n2 = m2.verts.length, fronts = streetSides(m2);
  if (line.length === n2) sides(m2).forEach((s, i) => {
    if ((m2.setbacks[s.name] || 0) <= 0.05) return;
    out2.pave.push([s.a, s.b, line[(i + 1) % n2], line[i]]);
    if (!fronts.has(s.name)) out2.passage.push(...passage(m2, s));
  });
  for (const s of sides(m2)) {
    const mid = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    let w = 0;
    const along2 = m2.ways.filter((x) => {
      if (isDrive(x)) return false;
      const c = curbs(x);
      if (!c) return false;
      const C = centreline(x);
      return C.some((q, i) => {
        if (!i) return false;
        const p = C[i - 1], d = sub3(q, p), L = len3(d) || 1, t = [d[0] / L, d[1] / L], k = dot2(sub3(mid, p), t);
        if (Math.abs(dot2(t, s.t)) < 0.996 || k < -1 || k > L + 1) return false;
        const off2 = dot2(sub3(p, mid), s.out), left2 = dot2([-t[1], t[0]], s.out) < 0;
        if (Math.abs(off2 - halfRow(x)) > 0.8) return false;
        w = Math.max(w, off2 - (left2 ? c.l : c.r));
        return true;
      });
    });
    if (!along2.length || w < WALK_MIN) continue;
    const at = (u, v) => [s.a[0] + s.t[0] * u + s.out[0] * v, s.a[1] + s.t[1] * u + s.out[1] * v], uv = (p) => [dot2(sub3(p, s.a), s.t), dot2(sub3(p, s.a), s.out)];
    const beyond = Math.max(0, spec.beyond || 0);
    let lo = -beyond, hi = s.L + beyond;
    for (const j of J.list) {
      const [ju, jv] = uv(j.at);
      if (jv < 0 || jv > w + 40) continue;
      for (const A of j.arms) if (along2.some((x) => x.id === A.street)) {
        const e = ju + dot2(A.d, s.t) * (A.x + CROSS_W);
        if (dot2(A.d, s.t) < 0 && e > s.L / 2) hi = Math.min(hi, e);
        if (dot2(A.d, s.t) > 0 && e < s.L / 2) lo = Math.max(lo, e);
      }
    }
    for (const a of J.aprons) if (along2.some((x) => x.id === a.street)) {
      const u = [...a.poly, ...(a.open?.ramps || []).map((r2) => rampPt(r2, 0, r2.d + 0.2 - OPEN))].map((p) => uv(p)[0]), u0 = Math.min(...u), u1 = Math.max(...u);
      if (u0 > s.L / 2 && u0 < s.L + 3) hi = Math.min(hi, u0);
      if (u1 < s.L / 2 && u1 > -3) lo = Math.max(lo, u1);
    }
    if (hi - lo < 4) continue;
    const zone = Math.min(ZONE, w - CURB_TOP - WALK_MIN), v1 = w - CURB_TOP, v0 = v1 - Math.max(0, zone), planted = zone >= ZONE_MIN;
    const row = (m2.trees || []).filter((t) => Math.abs(uv([t[0], t[1]])[1] - w) < 1.5).map((t) => ({ u: uv([t[0], t[1]])[0], h: t[2] || 6, f: t[3] })).filter((t) => t.u > -ROW_REACH && t.u < s.L + ROW_REACH);
    const R = rhythm(row.map((t) => t.u), s.L), away = (u) => Math.max(-u, u - s.L, 0), next = [...row].sort((p, q) => away(p.u) - away(q.u)).slice(0, 3), h = row.length ? median(next.map((t) => t.h)) : 6, form = next.find((t) => t.f)?.f, places = [];
    for (let u = R.first; u <= Math.min(s.L, hi - TREE_CLEAR); u += R.step) if (u >= Math.max(0, lo + TREE_CLEAR)) places.push(u);
    const rect = (a, b, c, d) => [at(a, c), at(b, c), at(b, d), at(a, d)];
    if (planted && places.length) {
      const free = places.filter((u) => !row.some((t) => Math.abs(t.u - u) < 3));
      if (spec.trees !== false) out2.trees.push(...free.map((u) => form ? [...at(u, (v0 + v1) / 2), h, form] : [...at(u, (v0 + v1) / 2), h]));
      const pockets = [], mid2 = (v0 + v1) / 2;
      if (spec.seats !== false) {
        for (let i = 1; i < places.length; i++) {
          const u = (places[i - 1] + places[i]) / 2;
          if (places[i] - places[i - 1] < POCKET + 3) continue;
          pockets.push([u - POCKET / 2, u + POCKET / 2]);
          out2.benches.push(rect(u - 0.9, u + 0.9, mid2 - 0.25, mid2 + 0.25));
        }
        const e0 = Math.max(0, lo) + OPEN, e1 = Math.min(s.L, hi) - OPEN, ends = [[e0, places[0] - 1.2], [places[places.length - 1] + 1.2, e1]].sort((a, b) => b[1] - b[0] - a[1] + a[0])[0], n3 = Math.min(4, Math.floor((ends[1] - ends[0] - 1.2) / 0.9) + 1), c = (ends[0] + ends[1]) / 2;
        for (let i = 0; i < n3; i++) {
          const u = c + (i - (n3 - 1) / 2) * 0.9;
          const h2 = [at(u, mid2 - 0.4), at(u, mid2 + 0.4)];
          if (!(m2.built?.poles || []).some((p) => h2.some((q) => Math.hypot(p.at[0] - q[0], p.at[1] - q[1]) < 0.9))) out2.hoops.push(h2);
        }
        if (n3 > 0) pockets.push([c - (n3 - 1) * 0.45 - 0.6, c + (n3 - 1) * 0.45 + 0.6]);
      }
      if (spec.beds !== false) {
        let u = lo + OPEN;
        for (const [a, b] of [...pockets].sort((x, y) => x[0] - y[0]).concat([[hi - OPEN, Infinity]])) {
          if (a - u > 0.8) out2.strip.push(rect(u, a, v0, v1));
          u = Math.max(u, b);
        }
      }
    }
    const deep = planted ? v0 : v1;
    out2.sides.push({ side: s.name, width: w, walk: deep, spacing: R.step, trees: planted ? places.length : 0, from: R.from });
  }
  return out2;
}
function facing(m2, s, kinds, reach) {
  const uv = (p) => [dot2(sub3(p, s.a), s.t), dot2(sub3(p, s.a), s.out)], out2 = [];
  for (const k of m2.context) if (kinds.includes(k.kind)) k.pts.forEach((p, i) => {
    const a = uv(p), b = uv(k.pts[(i + 1) % k.pts.length]), lo = Math.max(0, Math.min(a[0], b[0])), hi = Math.min(s.L, Math.max(a[0], b[0])), v = (a[1] + b[1]) / 2;
    if (hi - lo >= 1 && Math.abs(a[1] - b[1]) <= 0.3 && Math.min(a[1], b[1]) > 0 && v <= reach) out2.push({ lo, hi, v });
  });
  return out2.sort((a, b) => a.v - b.v);
}
var PASSAGE = 6;
function passage(m2, s) {
  const at = (u, v) => [s.a[0] + s.t[0] * u + s.out[0] * v, s.a[1] + s.t[1] * u + s.out[1] * v], E = facing(m2, s, ["park", "building"], PASSAGE), cut = [.../* @__PURE__ */ new Set([0, s.L, ...E.flatMap((e) => [e.lo, e.hi])])].sort((a, b) => a - b);
  const near = (a, b) => E.find((e) => e.lo <= a + 1e-6 && e.hi >= b - 1e-6)?.v, w = cut.slice(1).map((b, i) => near(cut[i], b));
  return cut.slice(1).flatMap((b, i) => {
    const a = cut[i], v = w[i] ?? (b - a < 2 ? Math.min(w[i - 1] ?? Infinity, w[i + 1] ?? Infinity) : Infinity);
    return b - a > 0.01 && Number.isFinite(v) ? [[at(a, 0), at(b, 0), at(b, v), at(a, v)]] : [];
  });
}

// ../adel-office/CAD/markup/src/core/built.ts
var DASH = 3;
var GAP = 3;
var way = (deg) => [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)];
var off = (p, d, f, s = 0) => [p[0] + d[0] * f - d[1] * s, p[1] + d[1] * f + d[0] * s];
var box = (p, d, f0, f1, w) => [off(p, d, f0, -w / 2), off(p, d, f1, -w / 2), off(p, d, f1, w / 2), off(p, d, f0, w / 2)];
function paintBands(lines = []) {
  return lines.flatMap((l) => l.pts.slice(1).flatMap((b, i) => {
    const a = l.pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.02) return [];
    const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], out2 = [];
    for (let s = 0; s < L; s += l.dash ? DASH + GAP : L) out2.push({ poly: box(a, d, s, Math.min(L, l.dash ? s + DASH : L), l.w), ...l.yellow ? { yellow: true } : {} });
    return out2;
  }));
}
var headAt = (p, on) => on !== void 0 && p.arm ? off(p.at, way(p.arm.to), on) : p.at;
var islandCurb = (i) => [...i.pts, i.pts[0]];
function arrowBands(a) {
  const d = way(a.to), q = (f, s) => off(a.at, d, f, s), L = [[q(-2.5, 0), q(0, 0)]];
  for (const t of a.turns) {
    if (t === "s") L.push([q(0, 0), q(1.5, 0)], [q(1, 0.35), q(1.5, 0), q(1, -0.35)]);
    else {
      const g = t === "l" ? 1 : -1;
      L.push([q(0, 0), q(0.6, 0.9 * g)], [q(0.2, 0.95 * g), q(0.6, 0.9 * g), q(0.55, 0.45 * g)]);
    }
  }
  return L.flatMap((l) => {
    const A = offsetLine(l, 0.1), B = offsetLine(l, -0.1);
    return l.slice(1).map((_, i) => [A[i], A[i + 1], B[i + 1], B[i]]);
  });
}

// ../adel-office/Rulebook/parking.json
var parking_default = {
  meta: {
    name: "parking",
    version: "1.0",
    date: "2026-12-03",
    about: "The parking engine's numbers (Plan Studio Step P): stalls by angle, aisles, accessible stalls, curbs and wheel stops, the way in, columns, clear height, how many spaces. The app (CAD/markup/src/core/parking.ts) and the engine (CAD/tools/plan_parking.py) read this file; never type these numbers into code (Step 9 one brain). Change a number here and both follow.",
    units: "metres; angles in degrees between the stall and the aisle",
    status: "reference values from the sources below until Adel confirms them (Rulebook/library/questions-for-adel.md, section G)"
  },
  law: {
    _about: "Yemeni Building Law No. 19 of 2002 (read 2026-12-03, mohamah.net republication). The law sets when parking is required and the basement height; stall sizes, ramps and ratios are left to the executive regulations (Art. 20), which we do not have: Adel gives them per project.",
    inside_plot_over_floors: 5,
    inside_plot_over_flats: 10,
    inside_plot_article: "Art. 20: a building of more than five floors or ten flats is licensed only with car parking inside the plot, as the executive regulations set",
    basement_clear_height: 2.5,
    basement_article: "Art. 29 (3)(c): basement (\u0627\u0644\u0642\u0628\u0648) clear height at least 2.50 m; Art. 2: a basement is any floor below road level",
    covered_parking_floor_area: "Art. 2: covered car parking does not count in the floor area (\u0627\u0644\u0645\u0633\u0627\u062D\u0629 \u0627\u0644\u0637\u0627\u0628\u0642\u064A\u0629)",
    toilet_article: "Art. 40: car parks need a toilet unit, details in the executive regulations"
  },
  stall: {
    _about: "Car stall, painted lines. Desirable 2.50 x 5.00 (Nottinghamshire Highway Design Guide 4.2.3; Neufert / Metric Handbook 2.4-2.5 x 4.8-5.0); 2.40 x 4.80 is the absolute minimum. An end stall against a wall or column is wider.",
    w: 2.5,
    l: 5,
    w_min: 2.4,
    l_min: 4.8,
    end_against_wall_w: 3.3,
    parallel_l: 6,
    parallel_w: 2.5
  },
  angles: {
    _about: "Per stall angle: the aisle each needs. Angled stalls are one-way (cars enter forward and turn the same way), 90 degrees two-way. Stall depth across the aisle = l * sin(a) + w * cos(a); width along the aisle = w / sin(a). Aisles for 90 / 60 / 45 from Nottinghamshire 4.2.4 (typical, 2.4 m bays); two-way minimum 5.0, usually 6.0.",
    "90": {
      aisle_one_way: 6,
      aisle_two_way: 6
    },
    "60": {
      aisle_one_way: 4.2,
      aisle_two_way: 6
    },
    "45": {
      aisle_one_way: 3.6,
      aisle_two_way: 6
    },
    "0": {
      aisle_one_way: 3.5,
      aisle_two_way: 6
    },
    default: 90,
    two_way_min: 5
  },
  accessible: {
    _about: "Accessible stall: a standard stall plus a hatched transfer zone 1.20 wide beside it (BS 8300-1 / UK practice; the Nottinghamshire guide shows it in a drawing). Share: 5 % rounded up of the spaces when more than 5, else 1 (Nottinghamshire 4.2.5, residential / employee visitors). Placed nearest the way in.",
    zone: 1.2,
    share: 0.05,
    share_over: 5,
    min: 1
  },
  curb: {
    _about: "Surface lots: a 0.15 m kerb round the lot and its islands; a wheel stop 0.75 from the back of each stall that faces a kerb, wall or landscaping (common practice 0.60-0.75; keeps bumpers off walls and planting). End-of-row islands where the row leaves at least island_min of paving. Kerb fillets: the lot corners are rounded with lot_corner_r and the islands with island_r (interior radii for perimeter kerbing and islands may come down to 2.13 m, University of Arkansas Parking Lot Standards 1.1.3(B)(2)); an island too narrow for that takes half its width. Tree islands at least tree_island_w (2.44, UA 1.1.4(E)(1)(b); Kitchener 2.6).",
    height: 0.15,
    wheel_stop_back: 0.75,
    wheel_stop_len: 1.8,
    wheel_stop_w: 0.15,
    island_min: 1.2,
    lot_corner_r: 2.1,
    island_r: 2.1,
    tree_island_w: 2.4
  },
  circulation: {
    _about: "Every aisle joins the way in; angled (one-way) aisles join at both ends so cars can circulate. Entry from a street: one-way 3.5, two-way 6.0 (same as a two-way aisle). Car turning: AASHTO design vehicle P, inside radius 4.4, outside 7.3. A dead-end aisle (joined at one end only) is flagged, never silent. Where a row aisle meets a cross aisle the inside corner is kept clear on an arc of aisle_corner_r (inside turning radius on internal aisles at least 3.96 m, UA 1.1.3(B)(2)): stalls in the swept corner go and the corner becomes a kerbed island. The way in from the street gets kerb returns of entry_return_r (at least 3.96 m, UA 1.1.3(A)(3); 15 m where buses or trucks turn).",
    entry_one_way: 3.5,
    entry_two_way: 6,
    turn_inside_r: 4.4,
    turn_outside_r: 7.3,
    aisle_corner_r: 4,
    entry_return_r: 4
  },
  structure: {
    _about: "Ground-floor parking under the building: columns 0.40 between groups of three stalls on the stall front line (they never narrow a stall or the aisle); clear height for ground-floor parking 2.20 (Metric Handbook); a basement needs 2.50 by law (see law).",
    column: 0.4,
    column_every: 3,
    clear_height: 2.2
  },
  provision: {
    _about: "How many spaces: per flat (Adel's default 1, card SI-03; the project can change it in record.json ground.perFlat).",
    per_flat: 1
  },
  types: {
    _about: "Stall types and size presets for the lot's controller. A preset sets the stall size of the whole lot; accessible, van-accessible and EV stalls are marked on standard stalls nearest the way in; motorbike bays fill the row ends too short for a car. Sources: compact 2.30 x 4.50 and generous 2.60 x 5.50 (Kitchener Urban Design Manual C 3.0: 2.6 x 5.5); van access aisle 2.44 (ADA 2010 502.3.1, 96 in); motorbike 1.50 x 2.50 with 1.00 between bikes (Nottinghamshire 4.2.9); EV stalls are standard size and do not count towards the general provision (Nottinghamshire 4.2.11).",
    presets: {
      standard: {
        w: 2.5,
        l: 5,
        name: "Standard 2.50 \xD7 5.00"
      },
      minimum: {
        w: 2.4,
        l: 4.8,
        name: "Minimum 2.40 \xD7 4.80"
      },
      compact: {
        w: 2.3,
        l: 4.5,
        name: "Compact 2.30 \xD7 4.50"
      },
      generous: {
        w: 2.6,
        l: 5.5,
        name: "Generous 2.60 \xD7 5.50"
      }
    },
    van_zone: 2.4,
    moto: {
      w: 1.5,
      l: 2.5,
      gap: 1
    },
    ev_counts_in_provision: false
  },
  islands: {
    _about: "Planted islands by hand: kept at each row end (end_w) and one every N stalls (every, island_w). 0 = only where the rows leave room. Defaults off: Adel's lots are tight.",
    end_w: 0,
    every: 0,
    island_w: 2.4
  }
};

// ../adel-office/CAD/markup/src/core/parking.ts
var PARK2 = parking_default;
var EPS = 1e-6;
var rad = (d) => d * Math.PI / 180;
function runs(rings, y) {
  const xs = [];
  for (const r2 of rings) for (let i = 0; i < r2.length; i++) {
    const a = r2[i], b = r2[(i + 1) % r2.length];
    if (a[1] > y !== b[1] > y) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
  }
  xs.sort((p, q) => p - q);
  const out2 = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out2.push([xs[i], xs[i + 1]]);
  return out2;
}
var meet2 = (A, B) => A.flatMap(([a0, a1]) => B.map(([b0, b1]) => [Math.max(a0, b0), Math.min(a1, b1)]).filter(([x, y]) => y - x > EPS));
function clear(rings, y0, y1) {
  const n2 = Math.max(2, Math.ceil((y1 - y0) / 0.2));
  let iv = runs(rings, y0 + 0.01);
  for (let i = 1; i <= n2; i++) iv = meet2(iv, runs(rings, Math.min(y1 - 0.01, y0 + (y1 - y0) * i / n2)));
  return iv;
}
var inside = (rings, p) => runs(rings, p[1]).some(([a, b]) => p[0] >= a - EPS && p[0] <= b + EPS);
var rot = (p, c, s) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
function ringArea(r2) {
  let s = 0;
  for (let i = 0; i < r2.length; i++) {
    const a = r2[i], b = r2[(i + 1) % r2.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}
function module(angle, twoWay, sz = {}) {
  const S = PARK2.stall, a = rad(angle), A = PARK2.angles[String(angle)], w = sz.w ?? S.w, l = sz.l ?? S.l;
  const aisle = sz.aisle ?? (angle === 90 ? A.aisle_two_way : twoWay ? A.aisle_two_way : A.aisle_one_way);
  if (angle === 0) return { D: sz.w ?? S.parallel_w, Wx: sz.l ?? S.parallel_l, lean: 0, A: aisle };
  if (angle === 90) return { D: l, Wx: w, lean: 0, A: aisle };
  const D = l * Math.sin(a) + w * Math.cos(a);
  return { D, Wx: w / Math.sin(a), lean: D / Math.tan(a), A: aisle };
}
var X0 = { sz: {}, endW: 0, every: 0, islandW: 0, moto: false };
function accNeed(total) {
  const A = PARK2.accessible;
  return total <= 0 ? 0 : total > A.share_over ? Math.ceil(total * A.share - EPS) : A.min;
}
function layoutLocal(R, angle, twoWay, phase, off2, join, side, entry, surface, turnR, X = X0) {
  const ys = R[0].map((p) => p[1]), Y0 = Math.min(...ys), Y1 = Math.max(...ys), M = module(angle, twoWay, X.sz);
  const seq = ["row", "aisle", "row"], bands = [];
  let y = Y0 + off2, i = phase;
  while (true) {
    const k = seq[i % 3], h = k === "row" ? M.D : M.A;
    if (y + h > Y1 + EPS) break;
    bands.push({ kind: k, y0: y, y1: y + h, ...k === "row" ? { face: i % 3 === 0 ? 1 : -1 } : {} });
    y += h;
    i++;
  }
  const aisleIx = bands.map((b, k) => b.kind === "aisle" ? k : -1).filter((k) => k >= 0);
  const stalls = [], aisles = [], issues = [], notes = [];
  const sense = /* @__PURE__ */ new Map();
  aisleIx.forEach((k, j) => sense.set(k, !twoWay && angle !== 90 && j % 2 ? -1 : 1));
  let row = 0;
  const aisleRuns = /* @__PURE__ */ new Map();
  for (const k of aisleIx) aisleRuns.set(k, clear(R, bands[k].y0, bands[k].y1));
  for (let k = 0; k < bands.length; k++) {
    const b = bands[k];
    if (b.kind !== "row") continue;
    const ak = b.face === 1 ? k + 1 : k - 1;
    if (!bands[ak] || bands[ak].kind !== "aisle") continue;
    const AR = aisleRuns.get(ak), s = sense.get(ak), iv = clear(R, b.y0, b.y1), front2 = b.face === 1 ? b.y1 : b.y0, back = b.face === 1 ? b.y0 : b.y1;
    row++;
    let n2 = 0;
    for (let [a0, a1] of iv) {
      if (surface && X.endW > 0) {
        a0 += X.endW;
        a1 -= X.endW;
      }
      const xs = [];
      let x = a0, k2 = 0;
      while (x + M.Wx + M.lean <= a1 + EPS) {
        xs.push(x);
        x += M.Wx;
        k2++;
        if (surface && X.every > 0 && k2 % X.every === 0) x += X.islandW;
      }
      for (const x0 of xs) {
        const f0 = s > 0 ? x0 : x0 + M.lean, b0 = s > 0 ? f0 + M.lean : f0 - M.lean;
        if (!AR.some(([x02, x1]) => f0 >= x02 - EPS && f0 + M.Wx <= x1 + EPS)) continue;
        const pts = [[f0, front2], [f0 + M.Wx, front2], [b0 + M.Wx, back], [b0, back]];
        stalls.push({ pts, kind: "std", row, n: ++n2 });
      }
    }
  }
  for (const k of aisleIx) {
    const b = bands[k], AR = aisleRuns.get(k), mine = stalls.filter((st) => Math.abs(st.pts[0][1] - b.y0) < EPS || Math.abs(st.pts[0][1] - b.y1) < EPS);
    for (const [x0, x1] of AR) {
      const here = mine.filter((st) => st.pts[0][0] >= x0 - EPS && st.pts[1][0] <= x1 + EPS);
      if (!here.length) continue;
      const lo = Math.min(...here.map((st) => st.pts[0][0])), hi = Math.max(...here.map((st) => st.pts[1][0]));
      aisles.push({ pts: [[lo, b.y0], [hi, b.y0], [hi, b.y1], [lo, b.y1]], a: [lo, (b.y0 + b.y1) / 2], b: [hi, (b.y0 + b.y1) / 2], oneWay: !twoWay && angle !== 90, ...sense.get(k) < 0 ? { rev: true } : {} });
    }
  }
  const oneWay = !twoWay && angle !== 90, CA = X.sz.aisle && !oneWay ? X.sz.aisle : PARK2.angles["90"].aisle_two_way, crossW = oneWay ? M.A : CA;
  const specs = [];
  if (join && aisles.length) {
    const yL = Math.min(...aisles.map((a) => a.pts[0][1])), yH = Math.max(...aisles.map((a) => a.pts[2][1]));
    const xmin = Math.min(...aisles.map((a) => a.pts[0][0])), xmax = Math.max(...aisles.map((a) => a.pts[1][0]));
    const atEnd = entry ? entry[0] <= xmin + crossW ? -1 : entry[0] >= xmax - crossW ? 1 : 0 : side;
    const ends = oneWay ? [-1, 1] : aisles.length < 2 && !entry ? [] : atEnd ? [atEnd] : entry ? [] : [-1];
    const ey = (y0, y1, e) => entry && atEnd === e ? [Math.min(y0, entry[1]), Math.max(y1, entry[1])] : [y0, y1];
    for (const e of ends) {
      const x0 = e < 0 ? xmin : xmax - crossW, [y0, y1] = ey(yL, yH, e);
      specs.push({ x0, x1: x0 + crossW, yL: y0, yH: y1, what: e < 0 ? "start" : "end" });
    }
    if (entry && !atEnd) {
      const x0 = Math.max(xmin, Math.min(xmax - CA, entry[0] - CA / 2));
      specs.push({ x0, x1: x0 + CA, yL: Math.min(yL, entry[1]), yH: Math.max(yH, entry[1]), what: "way-in", spine: true });
    }
  }
  for (const c of specs) {
    const { x0, x1, yL, yH } = c;
    for (let q = stalls.length - 1; q >= 0; q--) {
      const xs = stalls[q].pts.map((p) => p[0]), ysq = stalls[q].pts.map((p) => p[1]);
      if (Math.max(...xs) > x0 + EPS && Math.min(...xs) < x1 - EPS && Math.max(...ysq) > yL + EPS && Math.min(...ysq) < yH - EPS) stalls.splice(q, 1);
    }
    let ok = true;
    for (let yy = yL + 0.1; yy <= yH - 0.05; yy += 0.5) for (let xx = x0 + 0.05; xx <= x1 - 0.05; xx += 0.5) if (!inside(R, [xx, yy])) ok = false;
    if (!ok) issues.push(`the cross aisle at the ${c.what} of the rows leaves the area: the aisles are not joined there`);
    aisles.push({ pts: [[x0, yL], [x1, yL], [x1, yH], [x0, yH]], a: [(x0 + x1) / 2, yL], b: [(x0 + x1) / 2, yH], oneWay: oneWay && !c.spine, cross: true });
  }
  const cross2 = aisles.filter((a) => a.cross), front = (st, a) => Math.abs(st.pts[0][1] - a.pts[0][1]) < EPS || Math.abs(st.pts[0][1] - a.pts[2][1]) < EPS;
  const kept = [...cross2];
  for (const a of aisles.filter((q) => !q.cross)) {
    const xs = stalls.filter((st) => front(st, a)).flatMap((st) => [st.pts[0][0], st.pts[1][0]]);
    if (!xs.length) continue;
    let lo = Math.min(...xs), hi = Math.max(...xs), atL = false, atR = false;
    const ay = (a.pts[0][1] + a.pts[2][1]) / 2, run = clear(R, a.pts[0][1], a.pts[2][1]).find(([x0, x1]) => x0 <= lo + EPS && x1 >= hi - EPS) || [lo, hi];
    for (const c of cross2) {
      const c0 = c.pts[0][0], c1 = c.pts[1][0];
      if (ay < c.pts[0][1] - EPS || ay > c.pts[2][1] + EPS) continue;
      if (c1 <= hi && (c1 >= lo - EPS || run[0] <= c1 + EPS) && c0 <= lo + EPS) {
        lo = c1;
        atL = true;
      }
      if (c0 >= lo && (c0 <= hi + EPS || run[1] >= c0 - EPS) && c1 >= hi - EPS) {
        hi = c0;
        atR = true;
      }
      if (!oneWay && c0 > lo + EPS && c1 < hi - EPS) atL = atR = true;
    }
    a.pts = [[lo, a.pts[0][1]], [hi, a.pts[0][1]], [hi, a.pts[2][1]], [lo, a.pts[2][1]]];
    a.a = a.rev ? [hi, ay] : [lo, ay];
    a.b = a.rev ? [lo, ay] : [hi, ay];
    kept.push(a);
    if (oneWay && cross2.length && !(atL && atR)) issues.push("a one-way aisle is not joined at both ends: cars cannot go round");
    else if (!oneWay && cross2.length && !atL && !atR) issues.push("an aisle does not reach the cross aisle");
  }
  aisles.length = 0;
  aisles.push(...kept);
  if (aisles.filter((a) => !a.cross).length === 1 && !cross2.length) notes.push(oneWay ? "one one-way aisle: the way out at its far end" : "one aisle, entered from one end: a dead end, cars turn in the last stall");
  const turns = [], cornerIslands = [];
  if (turnR > 0) for (const a of aisles.filter((q) => !q.cross)) for (const c of aisles.filter((q) => q.cross)) {
    const c0 = c.pts[0][0], c1 = c.pts[1][0], cy0 = c.pts[0][1], cy1 = c.pts[2][1], ay0 = a.pts[0][1], ay1 = a.pts[2][1];
    const xs = [];
    if (Math.abs(a.pts[0][0] - c1) < 0.05 || c1 > a.pts[0][0] + EPS && c1 < a.pts[1][0] - EPS) xs.push([c1, 1]);
    if (Math.abs(a.pts[1][0] - c0) < 0.05 || c0 > a.pts[0][0] + EPS && c0 < a.pts[1][0] - EPS) xs.push([c0, -1]);
    for (const [cx, ux] of xs) for (const [cyy, vy] of [[ay0, -1], [ay1, 1]]) {
      if (cyy + vy * 0.1 < cy0 - EPS || cyy + vy * 0.1 > cy1 + EPS) continue;
      const C = [cx, cyy], O = [cx + ux * turnR, cyy + vy * turnR];
      const swept = (p) => {
        const du = (p[0] - C[0]) * ux, dv = (p[1] - C[1]) * vy;
        return du >= -EPS && du <= turnR + EPS && dv >= -EPS && dv <= turnR + EPS && Math.hypot(p[0] - O[0], p[1] - O[1]) > turnR + EPS;
      };
      let hit = false;
      for (let q = stalls.length - 1; q >= 0; q--) if (stalls[q].pts.some(swept)) {
        stalls.splice(q, 1);
        hit = true;
      }
      const arc = [];
      for (let k = 0; k <= 8; k++) {
        const t = Math.PI / 2 * (k / 8);
        arc.push([O[0] - ux * turnR * Math.cos(t), O[1] - vy * turnR * Math.sin(t)]);
      }
      turns.push(arc);
      if (hit || inside(R, [C[0] + ux * 0.5, C[1] + vy * 0.5])) cornerIslands.push({ C, poly: [C, ...arc] });
    }
  }
  const W = PARK2.curb;
  for (const st of stalls) {
    const [f0, f1, b1, b0] = st.pts, bm = [(b0[0] + b1[0]) / 2, (b0[1] + b1[1]) / 2], ax = [f0[0] - b0[0], f0[1] - b0[1]], L = Math.hypot(ax[0], ax[1]), u = [ax[0] / L, ax[1] / L];
    const out2 = [bm[0] - u[0] * 0.3, bm[1] - u[1] * 0.3];
    if (inside(R, out2) && stalls.some((o) => o !== st && pointInQuad(out2, o.pts))) continue;
    const c = [bm[0] + u[0] * W.wheel_stop_back, bm[1] + u[1] * W.wheel_stop_back], v = [-u[1], u[0]], h = Math.min(W.wheel_stop_len, PARK2.stall.w - 0.4) / 2;
    st.stop = [[c[0] - v[0] * h, c[1] - v[1] * h], [c[0] + v[0] * h, c[1] + v[1] * h]];
  }
  const islands = [], rects = [];
  if (surface) for (const b of bands.filter((q) => q.kind === "row")) {
    const mine = stalls.filter((st) => st.pts.some((p) => Math.abs(p[1] - b.y0) < EPS) && st.pts.some((p) => Math.abs(p[1] - b.y1) < EPS));
    if (!mine.length) continue;
    const spans = mine.map((st) => [Math.min(...st.pts.map((p) => p[0])), Math.max(...st.pts.map((p) => p[0]))]).sort((p, q) => p[0] - q[0]);
    for (const [x0, x1] of clear(R, b.y0, b.y1)) {
      let cur = x0;
      const gaps = [];
      for (const [s0, s1] of spans) {
        if (s1 < x0 || s0 > x1) continue;
        if (s0 - cur > 0) gaps.push([cur, s0]);
        cur = Math.max(cur, s1);
      }
      if (x1 - cur > 0) gaps.push([cur, x1]);
      for (let [g0, g1] of gaps) {
        for (const c of aisles.filter((a) => a.cross)) {
          const c0 = c.pts[0][0], c1 = c.pts[1][0];
          if (c0 <= g0 + EPS && c1 > g0) g0 = c1;
          if (c1 >= g1 - EPS && c0 < g1) g1 = c0;
        }
        if (X.moto && b.face) {
          const T = PARK2.types.moto, front2 = b.face === 1 ? b.y1 : b.y0, back = front2 - b.face * Math.min(T.l, b.y1 - b.y0);
          let x = g0 + 0.2;
          while (x + T.w <= g1 - 0.2 + EPS) {
            stalls.push({ pts: [[x, front2], [x + T.w, front2], [x + T.w, back], [x, back]], kind: "moto", row: -1, n: 0 });
            x += T.w + T.gap;
          }
          if (x > g0 + 0.2) continue;
        }
        if (g1 - g0 < W.island_min - EPS) continue;
        const w = g1 - g0, h = b.y1 - b.y0, cs = [[g1, b.y0], [g1, b.y1], [g0, b.y1], [g0, b.y0]];
        const turn = cs.map((q) => cornerIslands.findIndex((ci) => Math.hypot(ci.C[0] - q[0], ci.C[1] - q[1]) < 0.05));
        const rt = Math.min(turnR, w, h), rb = Math.min(W.island_r, w / 2, h / 2, turn.some((t) => t >= 0) ? Math.max(0, Math.min(w, h) - rt) : Infinity);
        rects.push({ g0, g1, y0: b.y0, y1: b.y1, r: turn.map((t) => t >= 0 ? rt : rb) });
        for (const t of turn) if (t >= 0) cornerIslands[t].poly = [];
      }
    }
  }
  for (let i2 = 0; i2 < rects.length; i2++) for (let j = 0; j < rects.length; j++) {
    const A = rects[i2], B = rects[j];
    if (i2 === j || !A || !B || Math.abs(A.y1 - B.y0) > EPS || Math.abs(A.g0 - B.g0) > 0.05 || Math.abs(A.g1 - B.g1) > 0.05) continue;
    rects[i2] = { g0: Math.max(A.g0, B.g0), g1: Math.min(A.g1, B.g1), y0: A.y0, y1: B.y1, r: [A.r[0], B.r[1], B.r[2], A.r[3]] };
    rects.splice(j, 1);
    i2 = -1;
    break;
  }
  for (const q of rects) islands.push(roundRect(q.g0, q.y0, q.g1, q.y1, q.r));
  if (surface) islands.push(...cornerIslands.map((c) => c.poly).filter((r2) => r2.length && !islands.some((q) => pointInQuad([r2[0][0] * 0.6 + r2[4][0] * 0.4, r2[0][1] * 0.6 + r2[4][1] * 0.4], q)) && inside(R, [r2.reduce((t, p) => t + p[0], 0) / r2.length, r2.reduce((t, p) => t + p[1], 0) / r2.length])));
  return { stalls, aisles, islands, turns, issues, notes, off: off2, phase };
}
function roundRect(x0, y0, x1, y1, r2) {
  const rs = typeof r2 === "number" ? [r2, r2, r2, r2] : r2, out2 = [];
  const cs = [[x1, y0, -1, 1, -Math.PI / 2, rs[0]], [x1, y1, -1, -1, 0, rs[1]], [x0, y1, 1, -1, Math.PI / 2, rs[2]], [x0, y0, 1, 1, Math.PI, rs[3]]];
  for (const [cx, cy, sx, sy, a0, rr] of cs) {
    if (rr <= 0.01) {
      out2.push([cx, cy]);
      continue;
    }
    const ox = cx + sx * rr, oy = cy + sy * rr;
    for (let k = 0; k <= 6; k++) {
      const t = a0 + Math.PI / 2 * (k / 6);
      out2.push([ox + rr * Math.cos(t), oy + rr * Math.sin(t)]);
    }
  }
  return out2;
}
function filletRing(ring, r2) {
  if (r2 <= 0.01 || ring.length < 3) return ring;
  let sa = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    sa += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = sa > 0, out2 = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[(i + ring.length - 1) % ring.length], v = ring[i], n2 = ring[(i + 1) % ring.length];
    const a = [p[0] - v[0], p[1] - v[1]], b = [n2[0] - v[0], n2[1] - v[1]], La = Math.hypot(a[0], a[1]), Lb = Math.hypot(b[0], b[1]);
    const cross2 = (v[0] - p[0]) * (n2[1] - v[1]) - (v[1] - p[1]) * (n2[0] - v[0]), convex = ccw ? cross2 > 1e-9 : cross2 < -1e-9;
    const ang = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (La * Lb || 1))));
    if (!convex || La < 1e-6 || Lb < 1e-6 || ang > Math.PI - 0.05) {
      out2.push(v);
      continue;
    }
    const t = Math.min(r2 / Math.tan(ang / 2), La * 0.45, Lb * 0.45), rr = t * Math.tan(ang / 2);
    const ua = [a[0] / La, a[1] / La], ub = [b[0] / Lb, b[1] / Lb], T1 = [v[0] + ua[0] * t, v[1] + ua[1] * t], T2 = [v[0] + ub[0] * t, v[1] + ub[1] * t];
    const bis = [ua[0] + ub[0], ua[1] + ub[1]], Lbis = Math.hypot(bis[0], bis[1]), dC = rr / Math.sin(ang / 2), C = [v[0] + bis[0] / Lbis * dC, v[1] + bis[1] / Lbis * dC];
    let a1 = Math.atan2(T1[1] - C[1], T1[0] - C[0]), a2 = Math.atan2(T2[1] - C[1], T2[0] - C[0]);
    let da = a2 - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 0; k <= 6; k++) {
      const tt = a1 + da * k / 6;
      out2.push([C[0] + rr * Math.cos(tt), C[1] + rr * Math.sin(tt)]);
    }
  }
  return out2;
}
function pointInQuad(p, q) {
  let c = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i], b = q[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function directions(outer) {
  const sides2 = outer.map((a, i) => {
    const b = outer[(i + 1) % outer.length];
    return { L: Math.hypot(b[0] - a[0], b[1] - a[1]), t: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  }).filter((s) => s.L >= 3).sort((p, q) => q.L - p.L).slice(0, 4);
  const out2 = [];
  for (const t of [0, ...sides2.map((s) => s.t)]) for (const d of [t, t + Math.PI / 2]) {
    const m2 = (d % Math.PI + Math.PI) % Math.PI;
    if (!out2.some((o) => Math.abs(o - m2) < rad(1) || Math.abs(Math.abs(o - m2) - Math.PI) < rad(1))) out2.push(m2);
  }
  return out2;
}
function parkLayout(rings, o = {}) {
  const angle = o.angle ?? PARK2.angles.default, twoWay = angle === 90 ? true : !!o.twoWay, join = o.join !== false, surface = !!o.surface;
  const turnR = o.turnR ?? (surface ? PARK2.circulation.aisle_corner_r : 0);
  const edge = surface ? filletRing(rings[0], PARK2.curb.lot_corner_r) : rings[0], RR = [edge, ...rings.slice(1)];
  const X = { sz: o.size || {}, endW: o.endW ?? PARK2.islands.end_w, every: o.every ?? PARK2.islands.every, islandW: o.islandW ?? PARK2.islands.island_w, moto: !!o.moto };
  const M = module(angle, twoWay, X.sz), period = 2 * M.D + M.A, area2 = ringArea(rings[0]) - rings.slice(1).reduce((t, r2) => t + ringArea(r2), 0);
  const W = { best: null, key: -Infinity };
  const hand = o.offset != null, dirs = o.dir != null ? [o.dir] : o.quick ? directions(rings[0]).slice(0, 3) : directions(rings[0]);
  const tops = [];
  const try1 = (R, E, side, phase, off2, dir2) => {
    const L2 = layoutLocal(R, angle, twoWay, phase, off2, join, E ? 0 : side, E, surface, turnR, X);
    const key = L2.stalls.filter((q) => q.kind !== "moto").length - L2.issues.length * 1e3;
    if (key > W.key) {
      W.key = key;
      W.best = { ...L2, dir: dir2 };
    }
    tops.push({ key, R, E, side, phase, off: off2, dir: dir2 });
    tops.sort((a, b) => b.key - a.key);
    if (tops.length > 6) tops.pop();
  };
  for (const dir2 of dirs) {
    const c2 = Math.cos(-dir2), s2 = Math.sin(-dir2), R = RR.map((r2) => r2.map((p) => rot(p, c2, s2)));
    const E = o.entry ? rot(o.entry, c2, s2) : null;
    const sides2 = E ? [-1] : o.quick ? [-1] : [-1, 1];
    const phases = hand ? [o.phase ?? 0] : o.quick ? [0] : [0, 1, 2], offs = [];
    if (hand) offs.push(o.offset);
    else for (let off2 = 0; off2 < period - EPS; off2 += 1) offs.push(off2);
    for (const side of sides2) for (const phase of phases) for (const off2 of offs) try1(R, E, side, phase, off2, dir2);
  }
  if (!hand && !o.quick) for (const t of [...tops]) for (const d of [-0.5, -0.25, 0.25, 0.5]) {
    const off2 = (t.off + d + period) % period;
    try1(t.R, t.E, t.side, t.phase, off2, t.dir);
  }
  const best = W.best, dir = best ? best.dir : 0, c = Math.cos(dir), s = Math.sin(dir), back = (p) => rot(p, c, s);
  const L = best || { stalls: [], aisles: [], islands: [], turns: [], issues: [], notes: [], dir: 0, off: 0, phase: 0 };
  const stalls = L.stalls.map((st) => ({ ...st, pts: st.pts.map(back), ...st.stop ? { stop: st.stop.map(back) } : {} })), aisles = L.aisles.map((a) => ({ ...a, pts: a.pts.map(back), a: back(a.a), b: back(a.b) }));
  const islands = L.islands.map((r2) => r2.map(back)), turns = L.turns.map((r2) => r2.map(back)), issues = [...L.issues], notes = [...L.notes];
  for (const p of o.removed || []) {
    const i = stalls.findIndex((st) => pointInQuad(p, st.pts));
    if (i >= 0) stalls.splice(i, 1);
  }
  const cars = () => stalls.filter((q) => q.kind !== "moto");
  const marks = o.marks || [], want = Math.max(o.accessible ?? (surface ? accNeed(cars().length) : 0), marks.filter((m2) => m2.kind === "acc" || m2.kind === "van").length);
  const vanWant = o.van ?? 0, evWant = o.ev ?? 0;
  const cross2 = aisles.find((a) => a.cross), target = o.entry ?? (cross2 ? [(cross2.a[0] + cross2.b[0]) / 2, (cross2.a[1] + cross2.b[1]) / 2] : stalls[0]?.pts[0] ?? [0, 0]);
  const cen = (q) => [q.pts.reduce((t, p) => t + p[0], 0) / 4, q.pts.reduce((t, p) => t + p[1], 0) / 4];
  let acc = 0, van = 0, ev = 0;
  const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const makeAcc = (st, kind) => {
    if (st.kind !== "std" || !stalls.includes(st)) return false;
    const nb = stalls.find((q) => q !== st && q.kind === "std" && q.row === st.row && Math.abs(q.n - st.n) === 1);
    if (!nb) return false;
    const zw = kind === "van" ? PARK2.types.van_zone : PARK2.accessible.zone, t = Math.min(1, zw / (angle === 0 ? X.sz.l ?? PARK2.stall.parallel_l : X.sz.w ?? PARK2.stall.w)), [f0, f1, b1, b0] = nb.pts, left2 = nb.n > st.n;
    st.kind = kind;
    st.zone = left2 ? [f0, lerp(f0, f1, t), lerp(b0, b1, t), b0] : [lerp(f1, f0, t), f1, b1, lerp(b1, b0, t)];
    stalls.splice(stalls.indexOf(nb), 1);
    if (kind === "van") van++;
    acc++;
    return true;
  };
  for (const m2 of marks) {
    const st = stalls.find((q) => pointInQuad(m2.at, q.pts));
    if (!st) continue;
    if (m2.kind === "acc" || m2.kind === "van") makeAcc(st, m2.kind);
    else if (m2.kind === "ev" && st.kind === "std") {
      st.kind = "ev";
      ev++;
    }
  }
  const near = () => [...stalls].sort((p, q) => Math.hypot(cen(p)[0] - target[0], cen(p)[1] - target[1]) - Math.hypot(cen(q)[0] - target[0], cen(q)[1] - target[1]));
  for (const st of near()) {
    if (van >= vanWant || acc >= Math.max(want, vanWant)) break;
    makeAcc(st, "van");
  }
  for (const st of near()) {
    if (acc >= want) break;
    makeAcc(st, "acc");
  }
  for (const st of near()) {
    if (ev >= evWant) break;
    if (st.kind === "std" && stalls.includes(st)) {
      st.kind = "ev";
      ev++;
    }
  }
  if (acc < want) issues.push(`${want} accessible stall${want === 1 ? "" : "s"} wanted, ${acc} placed (each needs a stall beside it for the ${PARK2.accessible.zone.toFixed(2)} m transfer zone)`);
  {
    let n2 = 0, m2 = 0;
    for (const st of stalls) st.n = st.kind === "moto" ? ++m2 : ++n2;
  }
  const curbs2 = surface ? [edge, ...islands] : [];
  const entry = o.entry ? { at: o.entry, w: twoWay ? PARK2.circulation.entry_two_way : PARK2.circulation.entry_one_way } : void 0;
  const returns = entry && surface ? entryReturns(rings[0], entry.at, entry.w, PARK2.circulation.entry_return_r) : [];
  if (o.entry && aisles.length) {
    const d = Math.min(...aisles.map((a) => distToQuad(o.entry, a.pts)));
    if (d > 1) issues.push(`the way in is ${d.toFixed(1)} m from the nearest aisle`);
  }
  const accN = stalls.filter((s2) => s2.kind === "acc" || s2.kind === "van").length, motoN = stalls.filter((s2) => s2.kind === "moto").length, total = stalls.length - motoN;
  return { stalls, aisles, islands, curbs: curbs2, returns, turns, off: L.off, phase: L.phase, entry, angle, dir, twoWay, counts: { total, std: total - accN - ev, acc: accN, accNeed: want, van, ev, moto: motoN }, area: Math.round(area2 * 10) / 10, perStall: total ? Math.round(area2 / total * 10) / 10 : 0, issues, notes };
}
function entryReturns(ring, at, w, r2) {
  let bi = 0, bd = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const d = distToQuad(at, [ring[i], ring[(i + 1) % ring.length], ring[(i + 1) % ring.length], ring[i]]);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  const a = ring[bi], b = ring[(bi + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  let n2 = [-t[1], t[0]];
  if (inside([ring], [at[0] + n2[0] * 0.3, at[1] + n2[1] * 0.3])) n2 = [-n2[0], -n2[1]];
  const out2 = [];
  for (const sg of [1, -1]) {
    const O = [at[0] + sg * t[0] * (w / 2 + r2) + n2[0] * r2, at[1] + sg * t[1] * (w / 2 + r2) + n2[1] * r2], arc = [];
    for (let k = 0; k <= 8; k++) {
      const th = Math.PI / 2 * (k / 8);
      arc.push([O[0] - n2[0] * r2 * Math.cos(th) - sg * t[0] * r2 * Math.sin(th), O[1] - n2[1] * r2 * Math.cos(th) - sg * t[1] * r2 * Math.sin(th)]);
    }
    out2.push(arc);
  }
  return out2;
}
function distToQuad(p, q) {
  if (pointInQuad(p, q)) return 0;
  let d = Infinity;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length], ab = [b[0] - a[0], b[1] - a[1]], L2 = ab[0] ** 2 + ab[1] ** 2, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (L2 || 1)));
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * ab[0], p[1] - a[1] - t * ab[1]));
  }
  return d;
}
var memo = /* @__PURE__ */ new Map();
function lotLayout(k, holes = [], quick = false) {
  const key = JSON.stringify([k, holes, quick]);
  let L = memo.get(key);
  if (!L) {
    L = parkLayout([k.pts, ...holes], { angle: k.angle ?? 90, twoWay: k.twoWay, entry: k.entry, accessible: k.acc, dir: k.dir, offset: k.offset, phase: k.phase, removed: k.removed, marks: k.marks, turnR: k.turnR, size: k.size, van: k.van, ev: k.ev, moto: k.moto, endW: k.endW, every: k.every, islandW: k.islandW, surface: true, quick });
    if (memo.size > 80) memo.clear();
    memo.set(key, L);
  }
  return L;
}

// ../adel-office/CAD/markup/src/core/streets3d.ts
var SURF = { sidewalk: "walk", trees: "green", median: "green", parking: "road", bike: "road", lane: "road", bus: "road", drive: "road", buffer: "road", turn: "road" };
var DASH2 = 3;
var GAP2 = 6;
var LINE_W = 0.12;
var STOP_W = 0.4;
var sub4 = (a, b) => [a[0] - b[0], a[1] - b[1]];
var add3 = (a, b) => [a[0] + b[0], a[1] + b[1]];
var mul3 = (a, k) => [a[0] * k, a[1] * k];
var unit3 = (a) => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
function band(L, w) {
  const out2 = [];
  for (let i = 1; i < L.length; i++) {
    const a = L[i - 1], b = L[i], t = unit3(sub4(b, a)), n2 = mul3([-t[1], t[0]], w / 2);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.02) continue;
    out2.push([add3(a, n2), add3(b, n2), sub4(b, n2), sub4(a, n2)]);
  }
  return out2;
}
function dashes(L, dash = DASH2, gap = GAP2) {
  const out2 = [];
  let on = true, left2 = dash, cur = [L[0]];
  for (let i = 1; i < L.length; i++) {
    let a = L[i - 1];
    const b = L[i];
    let seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (seg > 1e-6) {
      const step = Math.min(seg, left2), t = unit3(sub4(b, a)), q = add3(a, mul3(t, step));
      if (on) cur.push(q);
      seg -= step;
      left2 -= step;
      a = q;
      if (left2 <= 1e-6) {
        if (on && cur.length >= 2) out2.push(cur);
        on = !on;
        left2 = on ? dash : gap;
        cur = [q];
      }
    }
  }
  if (on && cur.length >= 2) out2.push(cur);
  return out2;
}
function streets3d(m2) {
  const out2 = { surfaces: [], paint: [], curbs: [], trees: [], cars: [], signals: [], lights: [] };
  const J = junctions(m2), DW = driveways(m2);
  let k = 0;
  out2.trees.push(...m2.trees || []);
  if (m2.frontage) out2.trees.push(...frontage(m2, m2.frontage).trees);
  for (const w of m2.ways) {
    const d = streetDraw(w, J.spans.get(w.id), [...DW.get(w.id) || [], ...alleyCuts(J.aprons, w.id)]);
    if (!d) continue;
    const alley = isDrive(w);
    for (const s of d.strips) out2.surfaces.push({ kind: SURF[s.kind], poly: s.poly, ...alley && s.kind === "drive" ? { alley } : {} });
    for (const a of d.aprons || []) out2.surfaces.push({ kind: "apron", poly: a });
    for (const g of d.greens || []) out2.paint.push({ poly: g, green: true });
    const clear2 = (p) => (d.clear || []).some((r2) => inPoly(p, r2));
    for (const l of d.lines) {
      if (l.style === "curb") {
        out2.curbs.push(l.pts);
        continue;
      }
      const yellow = l.style === "centre" || l.style === "ydash";
      for (const piece of l.style === "dash" || l.style === "ydash" ? dashes(l.pts) : [l.pts]) for (const q of band(piece, LINE_W)) out2.paint.push({ poly: q, ...yellow ? { yellow } : {} });
    }
    for (const a of d.arrows) {
      if (a.kind !== "bike") continue;
      const s = a.kind === "bike" ? 0.6 : 1.1, tip = add3(a.at, mul3(a.dir, s)), n2 = [-a.dir[1] * s * 0.4, a.dir[0] * s * 0.4], back = sub4(a.at, mul3(a.dir, s * 0.6));
      out2.paint.push({ poly: [tip, add3(back, n2), sub4(back, n2)] });
      for (const q of band([sub4(a.at, mul3(a.dir, s * 2.2)), back], 0.18)) out2.paint.push({ poly: q });
    }
    for (const [a, b] of d.stalls) for (const q of band([a, b], 0.1)) out2.paint.push({ poly: q });
    if (!hasRealTrees(m2, w)) out2.trees.push(...d.trees);
    for (const b of d.bays || []) {
      if (k++ % 3 === 2) continue;
      const along2 = Math.atan2(b.t[1], b.t[0]);
      out2.cars.push({ at: b.at, angle: b.park === "parallel" ? along2 : b.park === "angle" ? along2 + Math.PI / 4 : along2 + Math.PI / 2 });
    }
    for (const s of d.strips) if (s.kind === "sidewalk" && s.poly.length >= 4) {
      const half = s.poly.length / 2, A0 = s.poly.slice(0, half), B0 = s.poly.slice(half).reverse();
      const far = (L2) => {
        const q = L2[Math.floor(L2.length / 2)];
        return Math.min(...[...d.edges[0], ...d.edges[1]].map((e) => Math.hypot(e[0] - q[0], e[1] - q[1])));
      };
      const [A, B2] = far(A0) > far(B0) ? [A0, B0] : [B0, A0], wd = Math.hypot(A[0][0] - B2[0][0], A[0][1] - B2[0][1]) || 1, f = Math.min(0.6 / wd, 0.5);
      const L = A.map((p, i) => add3(mul3(p, 1 - f), mul3(B2[i] || p, f)));
      let acc = 12.5;
      for (let i = 1; i < L.length; i++) {
        const seg = Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]), t = unit3(sub4(L[i], L[i - 1]));
        while (acc <= seg) {
          const p = add3(L[i - 1], mul3(t, acc)), side = sub4(A[Math.min(i, A.length - 1)], B2[Math.min(i, B2.length - 1)]);
          if (!m2.built?.poles && !clear2(p)) out2.lights.push({ at: p, angle: Math.atan2(side[1], side[0]) });
          acc += 25;
        }
        acc -= seg;
      }
    }
  }
  for (const a of J.aprons) {
    out2.surfaces.push({ kind: a.open ? "road" : "apron", poly: a.poly, ...a.open ? { concrete: true } : {} });
    for (const p of a.open?.corners || []) out2.surfaces.push({ kind: "walk", poly: p });
    out2.curbs.push(...a.open?.curbs || []);
  }
  for (const t of J.tapers) {
    out2.surfaces.push({ kind: "road", poly: t.road });
    for (const w2 of t.walks) out2.surfaces.push({ kind: "walk", poly: w2 });
    for (const c of t.curbs) out2.curbs.push(c);
  }
  for (const j of J.list) {
    out2.surfaces.push({ kind: "road", poly: j.road });
    for (const p of j.pockets) {
      out2.surfaces.push({ kind: "road", poly: p.poly });
      for (const q of band(p.line, LINE_W)) out2.paint.push({ poly: q });
    }
    for (const c of j.corners) {
      out2.surfaces.push({ kind: "walk", poly: c.walk });
      out2.curbs.push(c.curb);
    }
    if (j.island) {
      const ring = (r2) => Array.from({ length: 36 }, (_, i) => [j.island.c[0] + r2 * Math.cos(i * Math.PI / 18), j.island.c[1] + r2 * Math.sin(i * Math.PI / 18)]);
      out2.surfaces.push({ kind: "road", poly: ring(j.island.R) }, { kind: "apron", poly: ring(j.island.r + 1) }, { kind: "island", poly: ring(j.island.r) });
    }
    for (const z of j.crossings) out2.paint.push({ poly: z });
    for (const z of j.bikes) out2.paint.push({ poly: z, green: true });
    for (const z of j.yields) out2.paint.push({ poly: z });
    for (const [a, b] of j.stops) for (const q of band([a, b], STOP_W)) out2.paint.push({ poly: q });
    out2.signals.push(...j.signals);
  }
  const B = m2.built;
  if (B) {
    for (const i of B.islands || []) {
      out2.surfaces.push({ kind: "walk", poly: i.pts });
      out2.curbs.push(islandCurb(i));
    }
    out2.paint.push(...paintBands(B.lines));
    for (const a of B.arrows || []) for (const q of arrowBands(a)) out2.paint.push({ poly: q });
    for (const p of B.poles || []) {
      for (const a of p.lamps || []) out2.lights.push({ at: p.at, angle: a * Math.PI / 180 });
      for (const k2 of p.heads || []) out2.signals.push({ at: headAt(p, k2.on), face: way(k2.face), kind: "signal" });
    }
  }
  for (const lot of m2.parking || []) {
    let L;
    try {
      L = lotLayout(lot);
    } catch {
      continue;
    }
    const rec = { ring: lot.pts, stripes: [], stops: [], islands: L.islands, curbs: L.curbs, acc: [], count: L.counts.total };
    (out2.lots ||= []).push(rec);
    out2.surfaces.push({ kind: "road", poly: lot.pts });
    for (const st of L.stalls) {
      const q = st.pts;
      if (q.length < 4) continue;
      const sides2 = [[q[0], q[1]], [q[1], q[2]], [q[2], q[3]], [q[3], q[0]]];
      const len4 = (s2) => Math.hypot(s2[1][0] - s2[0][0], s2[1][1] - s2[0][1]);
      const mid = (s2) => [(s2[0][0] + s2[1][0]) / 2, (s2[0][1] + s2[1][1]) / 2];
      const dA = (s2) => {
        const m22 = mid(s2);
        return L.aisles.length ? Math.min(...L.aisles.map((a) => segDist2(m22, a.a, a.b))) : 0;
      };
      const shortS = sides2.filter((s2) => len4(s2) <= Math.min(...sides2.map(len4)) + 0.01), open = shortS.sort((x, y) => dA(x) - dA(y))[0];
      for (const s2 of sides2) if (s2 !== open) {
        rec.stripes.push(s2);
        for (const b of band([s2[0], s2[1]], 0.1)) out2.paint.push({ poly: b });
      }
      if (st.stop) rec.stops.push(st.stop);
      if (st.kind === "acc" || st.kind === "van") rec.acc.push(q);
      if (st.zone) out2.paint.push({ poly: st.zone });
      if (st.stop) for (const b of band([st.stop[0], st.stop[1]], 0.15)) out2.paint.push({ poly: b, yellow: true });
      if (st.kind === "acc" || st.kind === "van") {
        const c = q.reduce((t, p2) => [t[0] + p2[0] / 4, t[1] + p2[1] / 4], [0, 0]);
        const r2 = 0.5;
        out2.paint.push({ poly: Array.from({ length: 12 }, (_, i) => [c[0] + r2 * Math.cos(i * Math.PI / 6), c[1] + r2 * Math.sin(i * Math.PI / 6)]) });
      } else if (k++ % 3 !== 2) {
        const c = q.reduce((t, p2) => [t[0] + p2[0] / 4, t[1] + p2[1] / 4], [0, 0]), lg = len4(sides2[0]) >= len4(sides2[1]) ? sides2[0] : sides2[1];
        out2.cars.push({ at: c, angle: Math.atan2(lg[1][1] - lg[0][1], lg[1][0] - lg[0][0]) });
      }
    }
    for (const isl of L.islands) out2.surfaces.push({ kind: "island", poly: isl });
    for (const c of L.curbs) out2.curbs.push([...c, c[0]]);
    for (const r2 of L.returns) out2.curbs.push(r2);
  }
  return out2;
}
var inPoly = (p, R) => {
  let c = false;
  for (let i = 0, j = R.length - 1; i < R.length; j = i++) {
    const a = R[i], b = R[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};
var segDist2 = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

// ../adel-office/CAD/markup/src/core/context3d.ts
var EDGE = 0.2;
var EDGE_H = 0.3;
var SILL = 0.7;
var HEAD = 0.35;
var PIER = 0.5;
var BAY = 8.5;
var BALC_W = 4.2;
var BALC_D = 1.5;
var RAIL = 1;
var SHOP_SILL = 0.4;
var FRAME = 0.9;
var FRAME_OUT = 0.3;
var PIER_W = 1.3;
var PIER_OUT = 0.45;
var CANOPY_D = 1.6;
var CANOPY_Z = 0.8;
var area = (r2) => r2.reduce((s, p, i) => {
  const q = r2[(i + 1) % r2.length];
  return s + p[0] * q[1] - q[0] * p[1];
}, 0) / 2;
function grow(ring, d) {
  const r2 = area(ring) > 0 ? ring : [...ring].reverse(), n2 = r2.length;
  const dir = (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  return r2.map((p, i) => {
    const u = dir(r2[(i + n2 - 1) % n2], p), v = dir(p, r2[(i + 1) % n2]), k = d / Math.max(0.3, 1 + u[0] * v[0] + u[1] * v[1]);
    return [p[0] + (u[1] + v[1]) * k, p[1] - (u[0] + v[0]) * k];
  });
}
function facadeSeg(g, N, floorH) {
  const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]);
  if (L < 0.2) return [];
  const t = [(g.b[0] - g.a[0]) / L, (g.b[1] - g.a[1]) / L], n2 = [t[1], -t[0]], out2 = [], f0 = g.from || 0, f1 = Math.min(N, g.to ?? N);
  const at = (s, o) => [g.a[0] + t[0] * s + n2[0] * o, g.a[1] + t[1] * s + n2[1] * o], rect = (s0, s1, o0, o1) => [at(s0, o0), at(s1, o0), at(s1, o1), at(s0, o1)];
  if (g.kind === "pier") return [{ pts: rect(0, L, 0, g.out ?? PIER_OUT), z0: f0 * floorH, h: (f1 - f0) * floorH + 0.6, kind: "context" }];
  for (let f = f0; f < f1; f++) {
    const z = f * floorH;
    if (g.kind === "window") {
      const w2 = Math.min(L - 0.4, Math.max(1.2, L * 0.62)), l2 = (L - w2) / 2;
      out2.push({ pts: rect(l2, l2 + w2, -0.1, 0.05), z0: z + SILL + 0.2, h: floorH - SILL - 0.75, kind: "ctxglass" }, { pts: rect(l2 - 0.06, l2 + w2 + 0.06, 0, 0.1), z0: z + SILL + 0.12, h: 0.08, kind: "context" });
      continue;
    }
    out2.push({ pts: rect(0.06, L - 0.06, -0.1, 0.08), z0: z + 0.1, h: floorH - 0.35, kind: "ctxglass" });
    for (let s = 0; s < L + 0.01; s += Math.max(1.2, L / Math.max(1, Math.round(L / 1.6)))) out2.push({ pts: rect(Math.max(0, s - 0.04), Math.min(L, s + 0.04), 0, 0.14), z0: z, h: floorH, kind: "context" });
    if (g.ledge) out2.push({ pts: rect(0, L + g.ledge * (g.kind === "glass" ? 1 : 0), 0, g.ledge), z0: z + floorH - 0.2, h: 0.2, kind: "context" });
    if (g.kind !== "balcony" || f === 0) continue;
    const w = Math.min(BALC_W, L - 0.3), l = (L - w) / 2, r2 = l + w, D = g.out ?? BALC_D;
    out2.push({ pts: rect(l, r2, 0, D), z0: z - 0.2, h: 0.2, kind: "context" }, ...[rect(l, r2, D - 0.06, D), rect(l, l + 0.06, 0, D), rect(r2 - 0.06, r2, 0, D)].map((pts) => ({ pts, z0: z, h: RAIL, kind: "ctxglass" })));
  }
  return out2;
}
function contextDetail(c, floorH) {
  const D = c.detail;
  if (!D || c.pts.length < 3) return [];
  const R = area(c.pts) > 0 ? c.pts : [...c.pts].reverse(), N = c.floors || 1, out2 = [], band2 = grow(R, D.frame ? FRAME_OUT : D.ledge ?? EDGE), bandH = D.frame ? FRAME : EDGE_H, pier = D.frame ? FRAME / 2 : PIER, z0 = (D.from || 0) * floorH, top = N * floorH;
  for (const g of D.segs || []) out2.push(...facadeSeg(g, N, floorH));
  if (D.terrace) band2.forEach((a, i) => {
    const b = band2[(i + 1) % band2.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n2 = [-(b[1] - a[1]) / L * 0.06, (b[0] - a[0]) / L * 0.06];
    out2.push({ pts: [a, b, [b[0] + n2[0], b[1] + n2[1]], [a[0] + n2[0], a[1] + n2[1]]], z0: top, h: RAIL, kind: "ctxglass" });
  });
  for (let f = D.from || 0; f < N; f++) {
    const z = f * floorH, sill = f === 0 ? SHOP_SILL : SILL;
    out2.push({ pts: band2, z0: z + floorH - bandH, h: bandH, kind: "context" });
    R.forEach((a, i) => {
      const b = R[(i + 1) % R.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 3 || (D.segs || []).some((g) => [g.a, g.b].every((q) => Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / L < 0.3))) return;
      const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n2 = [t[1], -t[0]], bays = Math.max(1, Math.round(L / BAY)), w = L / bays;
      const at = (s, o) => [a[0] + t[0] * s + n2[0] * o, a[1] + t[1] * s + n2[1] * o], rect = (s0, s1, o0, o1) => [at(s0, o0), at(s1, o0), at(s1, o1), at(s0, o1)];
      for (let k = 0; k < bays; k++) {
        const s = k * w;
        if (D.windows) out2.push(...[0, w / 2].flatMap((o) => facadeSeg({ a: at(s + o, 0), b: at(s + o + w / 2, 0), kind: "window", from: f, to: f + 1 }, N, floorH)));
        else out2.push({ pts: rect(s + pier, s + w - pier, -0.1, 0.04), z0: z + sill, h: floorH - (D.frame ? FRAME : EDGE_H + HEAD - 0.2) - sill, kind: "ctxglass" });
        if (D.canopy && f === 0 && !D.noCanopy?.includes(i)) out2.push({ pts: rect(s + pier, s + w - pier, 0, CANOPY_D), z0: floorH * CANOPY_Z, h: 0.12, kind: "context" });
        if (!D.balconies || bays > 2 && k % 2 === 1 || f === 0 || w < BALC_W + 1) continue;
        const m2 = s + w / 2, l = m2 - BALC_W / 2, r2 = m2 + BALC_W / 2;
        out2.push({ pts: rect(l, r2, 0, BALC_D), z0: z - 0.2, h: 0.2, kind: "context" }, { pts: rect(l, r2, BALC_D - 0.08, BALC_D), z0: z, h: RAIL, kind: "ctxglass" }, { pts: rect(l, l + 0.08, 0, BALC_D), z0: z, h: RAIL, kind: "ctxglass" }, { pts: rect(r2 - 0.08, r2, 0, BALC_D), z0: z, h: RAIL, kind: "ctxglass" });
      }
      if (f === (D.from || 0) && (D.piers || D.frame)) for (let k = 0; k <= bays; k++) {
        const half = D.frame ? FRAME / 2 : PIER_W / 2, s = Math.min(L - half, Math.max(half, k * w));
        out2.push({ pts: rect(s - half, s + half, 0, D.frame ? FRAME_OUT : PIER_OUT), z0, h: top - z0 + (D.frame ? 0 : 0.6), kind: "context" });
      }
    });
  }
  return out2;
}

// entry.ts
var [, , inp, out] = process.argv;
if (!inp) {
  console.error("usage: node streets.mjs site.json [site3d.json]");
  process.exit(1);
}
var m = JSON.parse(fs.readFileSync(inp, "utf8"));
m.verts ??= [];
m.setbacks ??= {};
m.context ??= [];
m.ways ??= [];
var n = 0;
for (const w of m.ways) {
  w.id ??= `s${++n}`;
  w.name ??= w.id;
  if (!w.strips && w.preset) w.strips = structuredClone(PRESETS[w.preset]?.strips || PRESETS.local.strips);
  w.strips ??= structuredClone(PRESETS.local.strips);
  w.bulge ??= w.pts.map(() => 0);
}
var r = m.ways.length ? streets3d(m) : { surfaces: [], paint: [], curbs: [], trees: [], cars: [], signals: [], lights: [] };
r.detail = m.context.filter((c) => c.kind === "building" && c.detail).map((c) => ({ id: c.id, masses: contextDetail(c, c.floorH || 3.2) }));
var json = JSON.stringify(r);
if (out) fs.writeFileSync(out, json);
else process.stdout.write(json);
console.error(`buildings with facade detail: ${r.detail.length}; streets: ${r.surfaces.length} surfaces, ${r.paint.length} paint marks, ${r.curbs.length} curbs, ${r.trees.length} trees, ${r.cars.length} cars, ${r.signals.length} signals/stops, ${r.lights.length} lights`);
