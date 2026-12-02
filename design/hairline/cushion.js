/**
 * Cushion: seven candles stand over a row of low pillows on a plinth, each
 * candle at its own height, like a price chart. The candle under the pointer
 * drops its lower wick; the pillow beneath it inflates to meet the wick, and
 * its neighbours puff a little, staggered outwards. The pillow that caught the
 * wick takes the bright edge. The slider is how far a pillow inflates.
 *
 * The pattern: one of many. Tweens on the 700ms curve, a stagger by distance,
 * and a hit test on each candle's rest centre, so a moving wick never flips
 * the choice.
 */
const {
  Cam, clamp, facing, fit, prism, proj, rings, tdone, tset, tval, tween,
  disposer, mk, pointer, put, register, solid,
} = HL;

const N = 7, G = 22, BW = 5, WK = 1.2, PW = 8;
const LOW = [46, 40, 52, 30, 44, 58, 50], HIGH = [70, 62, 80, 56, 66, 84, 74];
const TAIL = [10, 8, 12, 9, 9, 14, 10], UP = [6, 9, 5, 8, 7, 6, 9];
const PIL = [6, 5, 7, 5, 6, 7, 6], REST = 3, SPREAD = [1, 0.4, 0.15], STEP = 45;
const X0 = -PW - 6, X1 = (N - 1) * G + PW + 6, Y0 = -PW - 6, Y1 = PW + 6;

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let puff = value;

  // Fitted to the tallest candle and the most inflated pillow, so no pose leaves the frame.
  const C = Cam(45, 0.5, 1.58);
  fit(C, [[X0, Y0, -3], [X1, Y1, -3], [X1, Y0, 0], [X0, Y1, 0], [0, 0, 96], [(N - 1) * G, 0, 96]], 200, 166);
  const P = proj(C), front = facing(C);
  const box = (cx, w, b) => rings(cx - w, -w, cx + w, w, w * 0.6, b);

  const g = mk("g", {}, svg);
  // the plinth: one thin plate under the whole row
  const [pr, pi] = rings(X0, Y0, X1, Y1, 7, 1.6);
  put(solid(g), prism(P, front, pr, pi, -3, 0));

  const parts = [];
  for (let i = 0; i < N; i++) {
    const cx = i * G, grp = mk("g", {}, g);
    const pillow = solid(grp), wick = solid(grp), body = solid(grp), top = solid(grp);
    const [br, bi] = box(cx, BW, 1.1), [wr, wi] = box(cx, WK, 0.4), [plr, pli] = box(cx, PW, 1.8);
    put(body, prism(P, front, br, bi, LOW[i], HIGH[i]));
    put(top, prism(P, front, wr, wi, HIGH[i], HIGH[i] + UP[i]));
    parts.push({ cx, pillow, wick, wr, wi, plr, pli, h: tween(PIL[i]), tip: tween(LOW[i] - TAIL[i]), last: [NaN, NaN] });
  }

  function draw(i, h, tip) {
    const p = parts[i];
    if (h !== p.last[0]) put(p.pillow, prism(P, front, p.plr, p.pli, 0, h));
    if (tip !== p.last[1]) put(p.wick, prism(P, front, p.wr, p.wi, tip, LOW[i]));
    p.last = [h, tip];
  }

  const B = register(stage, (_dt, now) => {
    let moving = false;
    parts.forEach((p, i) => { draw(i, tval(p.h, now), tval(p.tip, now)); if (!tdone(p.h, now) || !tdone(p.tip, now)) moving = true; });
    return moving;
  });
  bag.add(B.unregister);

  // hit: the candle whose rest centre is nearest the pointer's screen x, inside the row's reach
  const centres = parts.map((p, i) => P(p.cx, 0, (LOW[i] + HIGH[i]) / 2)[0]);
  const half = (centres[1] - centres[0]) / 2;
  function hit([x]) {
    if (x < centres[0] - half || x > centres[N - 1] + half) return -1;
    let best = 0;
    centres.forEach((c, i) => { if (Math.abs(c - x) < Math.abs(centres[best] - x)) best = i; });
    return best;
  }

  let act = null;
  function setActive(a) {
    if (a === act) return;
    const now = performance.now(), from = a >= 0 ? a : act ?? REST;
    act = a;
    const lit = a >= 0 ? a : REST;
    parts.forEach((p, i) => {
      const d = Math.abs(i - from), delay = d * STEP;
      const up = a >= 0 ? (SPREAD[Math.abs(i - a)] ?? 0) * puff : i === REST ? puff * 0.35 : 0;
      const h = Math.min(PIL[i] + up, LOW[i] - 4);
      tset(p.h, h, now, delay);
      const reach = a >= 0 ? i === a : i === REST;
      tset(p.tip, reach ? h + 0.5 : LOW[i] - TAIL[i], now, delay);
      p.pillow.sil.classList.toggle("hi", i === lit);
    });
    read.textContent = a < 0 ? "rest" : "c " + String(a + 1).padStart(2, "0") + " · caught";
    B.wake();
  }

  setActive(-1);
  bag.add(pointer(stage, { move: (p) => setActive(hit(p)), leave: () => setActive(-1) }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { puff = clamp(v, 0, 26); const a = act; act = null; setActive(a); },
    destroy: bag.dispose,
  };
}

hairline({
  name: "cushion",
  means: "Candles over a row of pillows: the wick under the pointer drops, and the pillow beneath inflates to catch it.",
  rules: [1, 2, 5, 8],
  range: [10, 17, 24],
  tour: [[150, 150], [205, 175], [260, 200], null],
  mount,
});
