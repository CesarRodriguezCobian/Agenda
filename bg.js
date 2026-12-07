// Fondo animado: chispas que suben + hexágonos hextech a la deriva.
(() => {
  const canvas = document.getElementById('bg');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const COLORS = ['255,45,149', '25,211,218', '217,178,95', '139,61,255'];
  const rnd = (a, b) => a + Math.random() * (b - a);

  let w = 0, h = 0, parts = [], hexes = [], raf = 0, last = 0;

  const spawnPart = (init) => {
    const x = rnd(0, w);
    return {
      bx: x, x, y: init ? rnd(0, h) : h + 10, r: rnd(0.8, 2.6), vy: rnd(8, 28),
      sway: rnd(8, 26), ph: rnd(0, 6.28), sp: rnd(0.4, 1.1), a: rnd(0.4, 0.9),
      c: COLORS[Math.floor(rnd(0, COLORS.length))],
    };
  };
  const spawnHex = (init) => ({
    x: rnd(0, w), y: init ? rnd(0, h) : h + 120, s: rnd(30, 90), rot: rnd(0, 6.28), vr: rnd(-0.12, 0.12), vy: rnd(4, 10),
  });

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    parts = Array.from({ length: Math.round(Math.min(70, (w * h) / 16000)) }, () => spawnPart(true));
    hexes = Array.from({ length: 5 }, () => spawnHex(true));
    draw(0);
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);

    ctx.lineWidth = 1.2;
    for (const p of hexes) {
      p.y -= p.vy * dt;
      p.rot += p.vr * dt;
      if (p.y < -p.s * 2) Object.assign(p, spawnHex(false));
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = p.rot + (i * Math.PI) / 3;
        const px = p.x + Math.cos(a) * p.s;
        const py = p.y + Math.sin(a) * p.s;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(217,178,95,.10)';
      ctx.stroke();
    }

    for (const p of parts) {
      p.y -= p.vy * dt;
      p.ph += p.sp * dt;
      p.x = p.bx + Math.sin(p.ph) * p.sway;
      if (p.y < -10) Object.assign(p, spawnPart(false));
      const alpha = p.a * (0.6 + 0.4 * Math.sin(p.ph * 2.3));
      ctx.fillStyle = `rgba(${p.c},${alpha * 0.18})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 4, 0, 6.2832);
      ctx.fill();
      ctx.fillStyle = `rgba(${p.c},${alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, 6.2832);
      ctx.fill();
    }
  }

  function loop(t) {
    const dt = Math.min((t - last) / 1000, 0.05);
    last = t;
    draw(dt);
    raf = requestAnimationFrame(loop);
  }

  function start() {
    cancelAnimationFrame(raf);
    if (reduceMotion.matches || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });
  document.addEventListener('visibilitychange', start);
  reduceMotion.addEventListener('change', start);

  resize();
  start();
})();
