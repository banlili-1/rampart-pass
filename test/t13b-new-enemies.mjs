// T13b 自检：直接驱动 4 个新敌型绘制函数（config 未落地时 smoke 不覆盖）
function mockCtx(canvas) {
  const base = {
    canvas,
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 10 }),
    save() {}, restore() {},
    arc(x, y, r) { if (!(r >= 0)) throw new Error('arc radius ' + r); },
    ellipse(x, y, rx, ry) { if (!(rx >= 0) || !(ry >= 0)) throw new Error('ellipse radius ' + rx + ',' + ry); },
  };
  return new Proxy(base, {
    get(t, p) { if (p in t) return t[p]; return () => {}; },
    set(t, p, v) { t[p] = v; return true; },
  });
}
globalThis.document = {
  createElement() {
    const c = { width: 0, height: 0, style: {} };
    c.getContext = () => mockCtx(c);
    return c;
  },
};

const { Renderer } = await import('../js/renderer.js');
const canvas = document.createElement('canvas');
canvas.width = 2048; canvas.height = 768;
const r = new Renderer(canvas);
const ctx = mockCtx(canvas);
const R = 40;
const types = ['pilgrim', 'breaker', 'idol', 'idolEcho'];
const variants = [
  { low: false, wind: 0, sinceHit: 9, cryK: 0, sumIdx: 0, stun: false, flashA: 0 },
  { low: false, wind: 0.9, sinceHit: 0.05, cryK: 0.8, sumIdx: 2, stun: false, flashA: 0.7 },
  { low: true, wind: 0.4, sinceHit: 9, cryK: 0, sumIdx: 1, stun: true, flashA: 0 },
  { low: true, wind: 0, sinceHit: 0.2, cryK: 0, sumIdx: 0, stun: false, flashA: 0.3 },
];
let fails = 0;
for (const type of types) {
  for (const v of variants) {
    const S = { R, ph: 1.23, t: 2.5, id: 7, motion: 1, low: v.low, wind: v.wind, sinceHit: v.sinceHit, stun: v.stun, engaged: true, hpPct: 0.55, flashA: v.flashA, sumIdx: v.sumIdx, cryK: v.cryK, ringK: v.cryK, drumK: 0, small: false, flapPh: 0 };
    try {
      const fn = r['_e' + type[0].toUpperCase() + type.slice(1)];
      ctx.save(); fn.call(r, ctx, S); ctx.restore();
      r._flashSil(ctx, type, R);
      r._spawnDeathFx({ type, x: 5.5, y: 4.5, R: type === 'idol' ? 48 : 26, hp: 0 });
    } catch (e) {
      console.error('[T13b] FAIL', type, JSON.stringify(v), e.stack || e);
      fails++;
    }
  }
}
console.log(fails ? '[T13b] ' + fails + ' failures' : '[T13b] 4 类型 × 4 变体 绘制/死亡特效 全部通过');
process.exitCode = fails ? 1 : 0;
