// The mini agent: the persona on screen's own face at icon size — the same full-quality vector portrait the main
// avatar wears (people.js), cropped to the head and hair, without the matrix code streams that play around her on
// screen — drawn on a small canvas in the poses of a background agent's life: hatch, fly, work, wait, done, fail,
// stop. The persona comes from R.look (host.js sets it from the sidecar), so a background agent's icon is the
// persona actually on screen, whatever look that is.
// Also the pixel-art file icons of the "made" shelf and fileKind.
// API: Roamie.minis.draw(ctx, { size, dpr, pose, t, time, glyph, vx, vy, squash, reduce, seed }), .icon(kind),
//      .fileKind(name, dir), .palette(look), .KINDS
(() => {
  const R = window.Roamie;

  // ---------- which icon a file gets ----------
  const EXT = {
    doc: 'txt md markdown rtf doc docx odt pages', pdf: 'pdf', web: 'html htm', image: 'png jpg jpeg gif webp svg bmp tif tiff heic ico avif',
    sheet: 'csv tsv xls xlsx ods numbers', slides: 'ppt pptx key odp',
    code: 'js mjs cjs ts tsx jsx py rb go rs java c cc cpp h hpp cs css scss json yml yaml toml sh bash zsh swift kt php sql xml lua',
    model: 'stl obj glb gltf fbx 3mf usdz ply blend', audio: 'mp3 wav m4a aac flac ogg opus aiff aif', video: 'mp4 mov webm mkv avi m4v',
    archive: 'zip tar gz tgz bz2 xz 7z rar dmg',
  };
  const BY_EXT = new Map(Object.entries(EXT).flatMap(([k, list]) => list.split(' ').map((e) => [e, k])));
  const KINDS = ['folder', 'doc', 'pdf', 'web', 'image', 'sheet', 'slides', 'code', 'model', 'audio', 'video', 'archive', 'other'];
  const fileKind = (name, dir = false) => {
    const n = String(name ?? '');
    if (dir || n.endsWith('/')) return 'folder';
    const m = /\.([a-z0-9]+)$/i.exec(n);
    return (m && BY_EXT.get(m[1].toLowerCase())) || 'other';
  };

  // ---------- pixel-art file icons: 12x12 grids in the Cortana blue family ----------
  const INK = { k: '#061322', d: '#0e4560', m: '#2ab6f0', a: '#78d2ff', h: '#e6f7ff' };
  const blank = () => Array.from({ length: 12 }, () => Array(12).fill('.'));
  const put = (g, cells, ch) => { for (const [r, c] of cells) if (g[r]?.[c] != null) g[r][c] = ch; };
  const row = (g, r, c0, c1, ch) => { for (let c = c0; c <= c1; c++) g[r][c] = ch; };
  const box = (g, r0, c0, r1, c1, fill) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r][c] = r === r0 || r === r1 || c === c0 || c === c1 ? 'a' : fill;
  };
  // A page with its corner folded over.
  const PAGE = ['.aaaaaaa....', '.adddddaa...', '.adddddama..', '.adddddaaaa.', ...Array(7).fill('.adddddddda.'), '.aaaaaaaaaa.'];
  const page = () => PAGE.map((r) => r.split(''));
  const GRIDS = {
    doc: () => { const g = page(); row(g, 2, 2, 5, 'h'); row(g, 5, 2, 8, 'm'); row(g, 7, 2, 9, 'm'); row(g, 9, 2, 6, 'm'); return g; },
    pdf: () => { const g = page(); row(g, 2, 2, 5, 'h'); row(g, 5, 2, 8, 'm'); for (let r = 7; r <= 9; r++) row(g, r, 2, 9, 'a'); put(g, [[8, 3], [8, 5], [8, 7]], 'k'); return g; },
    sheet: () => { const g = page(); row(g, 4, 2, 9, 'a'); for (const r of [6, 8]) row(g, r, 2, 9, 'm'); for (let r = 5; r <= 10; r++) put(g, [[r, 4], [r, 7]], 'm'); return g; },
    code: () => { const g = page(); put(g, [[6, 3], [7, 2], [8, 3], [6, 8], [7, 9], [8, 8], [5, 6], [6, 6], [7, 5], [8, 5], [9, 4]], 'h'); return g; },
    audio: () => { const g = page(); put(g, [[4, 7], [5, 7], [6, 7], [7, 7], [8, 7], [4, 8], [5, 9], [8, 5], [8, 6], [9, 4], [9, 5], [9, 6]], 'h'); return g; },
    video: () => { const g = page(); put(g, [[5, 4], [6, 4], [6, 5], [7, 4], [7, 5], [7, 6], [8, 4], [8, 5], [8, 6], [9, 4], [9, 5], [9, 6]], 'h'); return g; },
    archive: () => { const g = page(); for (let r = 1; r <= 7; r++) put(g, [[r, r % 2 ? 5 : 6]], 'h'); for (const r of [8, 9]) row(g, r, 5, 6, 'a'); return g; },
    other: () => { const g = page(); row(g, 5, 2, 8, 'm'); row(g, 7, 2, 7, 'm'); return g; },
    folder: () => { const g = blank(); box(g, 2, 0, 10, 11, 'd'); row(g, 1, 1, 4, 'a'); row(g, 4, 1, 10, 'm'); return g; },
    web: () => {
      const g = blank(); box(g, 1, 0, 10, 11, 'd'); row(g, 2, 1, 10, 'a'); put(g, [[2, 2], [2, 4], [2, 6]], 'k');
      put(g, [[4, 5], [4, 6], [5, 4], [5, 7], [6, 3], [6, 4], [6, 5], [6, 6], [6, 7], [6, 8], [7, 4], [7, 7], [8, 5], [8, 6]], 'h');
      put(g, [[5, 5], [5, 6], [7, 5], [7, 6]], 'm'); return g;
    },
    image: () => {
      const g = blank(); box(g, 1, 0, 10, 11, 'd'); put(g, [[3, 8], [3, 9], [4, 8], [4, 9]], 'h');
      put(g, [[5, 4], [6, 3], [6, 4], [6, 5], [6, 8]], 'a'); row(g, 7, 2, 6, 'm'); row(g, 7, 7, 9, 'm'); row(g, 8, 1, 10, 'm'); row(g, 9, 1, 10, 'm'); return g;
    },
    slides: () => {
      const g = blank(); box(g, 1, 0, 10, 11, 'd'); put(g, [[6, 2], [7, 2], [5, 4], [6, 4], [6, 8], [7, 8], [5, 8]], 'm');
      put(g, [[3, 6], [4, 6], [5, 6], [6, 6], [7, 6]], 'h'); row(g, 9, 5, 6, 'a'); row(g, 10, 3, 8, 'a'); return g;
    },
    model: () => ['............', '.....hh.....', '...hhhhhh...', '.hhhhhhhhhh.', '.aahhhhhhmm.', '.aaaahhmmmm.', '.aaaaammmmm.', '.aaaaammmmm.', '.aaaaammmmm.', '.aaaaammmmm.', '...aaammm...', '.....am.....'].map((r) => r.split('')),
  };
  const icons = new Map();
  // An inline SVG, one rect per lit cell (crisp at any scale). Decorative: the tile's button carries the name.
  const icon = (kind) => {
    if (icons.has(kind)) return icons.get(kind);
    const g = (GRIDS[kind] ?? GRIDS.other)();
    let rects = '';
    g.forEach((r, y) => r.forEach((ch, x) => { if (INK[ch]) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${INK[ch]}"/>`; }));
    const svg = `<svg viewBox="0 0 12 12" width="36" height="36" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`;
    icons.set(kind, svg);
    return svg;
  };

  // ---------- the mini agent ----------
  // Five levels of colour: 0 the darkest, 4 the brightest. They colour the things drawn around the face rather than
  // the face itself — the gathering dots of the hatch, the poof of a stop, the work glyph, the sparks of a done.
  // Which five depends on the look: R.look is the persona on screen (host.js sets it from the sidecar when it
  // changes), so those follow the persona's own colours rather than one fixed green.
  const rgbOf = (h) => `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',')})`;
  const ramp = (...hex) => hex.map(rgbOf);
  // Cortana is a hologram: her own blues, the same five people.js draws her in (its hInk, hDeep, hShade, hMid, hIce).
  const LOOK_PAL = { cortana: ramp('#05142e', '#294b84', '#4a7ab8', '#79b0e6', '#eef9ff') };
  // Every other look is drawn in the app's accent family (glass.js), so those follow the theme instead. The
  // fallbacks are glass.js's own values, for the tests, which load this file without it.
  let themedPal = null;
  const themed = () => {
    if (!themedPal) { const G = R.glass; themedPal = ramp(G?.INKDARK ?? '#042430', G?.DEEP ?? '#0e4560', G?.MID ?? '#2ab6f0', G?.ACC ?? '#78d2ff', G?.HOT ?? '#e6f7ff'); }
    return themedPal;
  };
  const palette = (look) => LOOK_PAL[look] ?? themed();
  let PAL = palette(null);
  // Called before every frame: a look that changed swaps the palette the poses draw in.
  const wearLook = (look) => { const p = palette(look); if (p !== PAL) PAL = p; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  const TAU = Math.PI * 2;
  // One of the palette's colours at an opacity, for the gradients and the soft light.
  const fade = (col, a) => col.replace('rgb(', 'rgba(').replace(')', `,${a})`);
  // Small glyphs (6x6, '#' lit) for what it's doing: writing, the web, a command, reading.
  const GLYPHS = {
    pen: ['....##', '...###', '..###.', '.###..', '##....', '#.....'],
    lens: ['.###..', '#...#.', '#...#.', '.###..', '....#.', '.....#'],
    gear: ['#.##.#', '.####.', '##..##', '##..##', '.####.', '#.##.#'],
    eye: ['......', '.####.', '#.##.#', '#.##.#', '.####.', '......'],
  };
  const ASK = ['.###.', '#...#', '....#', '..##.', '..#..', '.....', '..#..'];
  const bits = (ctx, rows, x, y, px, color) => {
    ctx.fillStyle = color;
    rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === '#') ctx.fillRect(Math.round(x + i * px), Math.round(y + j * px), px, px); });
  };

  // ---------- the miniature portrait ----------
  // The mini is not a redraw of the persona: it is the persona's own face. people.js draws every look's full-quality
  // vector portrait — the same renderer the main avatar wears — and the mini calls that renderer at icon size: the
  // portrait is drawn larger than the icon and cropped to the head and hair, so the body falls away below. The
  // matrix code streams that play around Cortana on screen are switched off for the mini (st.plain), so the icon is
  // the plain face, crisp at 24 px and up. Everything a pose does — tilting, squashing, fading, blinking,
  // materialising — is done around that one portrait.
  // Where each persona's head sits in its 200-unit portrait space (units above the body point), so the icon can be
  // centred on the head. Looks not listed here are human heads at about -17; the blob and the globe are centred.
  const HEAD_Y = { classic: 0, jarvis: 0, glayos: -24, cortana: -21, ultren: -14 };
  // The persona on screen, by the name the sidecar uses (R.look): JARVIS's globe, else the look's person from
  // people.js, else the classic blob. Null when none of those are loaded.
  const persona = () => (R.look === 'jarvis' ? R.jarvis : R.people?.[R.look] ?? R.classic);

  // The old hand-drawn head, kept only as a fallback for contexts without people.js loaded (the tests load this
  // file alone): a chin-length bob in the palette's five colours, in a 32-unit space.
  const HAIR = 'M0 -12.4C6.6 -12.4 10.9 -8.1 10.9 -1.6C10.9 4.1 9.9 8.7 8.3 11.3C7.4 12.6 5.5 12.3 5.8 10.6C6.6 6.6 6.9 2.2 6.4 -0.6L-6.4 -0.6C-6.9 2.2 -6.6 6.6 -5.8 10.6C-5.5 12.3 -7.4 12.6 -8.3 11.3C-9.9 8.7 -10.9 4.1 -10.9 -1.6C-10.9 -8.1 -6.6 -12.4 0 -12.4Z';
  const FACE = 'M0 -9.9C4.8 -9.9 7.8 -6.5 7.8 -1.5C7.8 3.6 5.5 7.6 2.3 9.4C0.8 10.2 -0.8 10.2 -2.3 9.4C-5.5 7.6 -7.8 3.6 -7.8 -1.5C-7.8 -6.5 -4.8 -9.9 0 -9.9Z';
  const FRINGE = 'M-8.6 -2.2C-9.2 -8.9 -4.8 -12 0.4 -12C5.9 -12 9 -8.6 9 -3C6.6 -6.8 3 -6.4 -0.9 -4.6C-4.1 -3.1 -6.4 -2.5 -8.6 -2.2Z';
  const RIM = 'M-10.1 -2.4C-10.1 -8.4 -6.6 -11.7 -1.1 -12';
  // Replays a compact path (M/L/C/Q/Z with bare numbers) into the context's current path.
  const trace = (ctx, d) => {
    ctx.beginPath();
    for (const m of d.matchAll(/([MLCQZ])([^MLCQZ]*)/g)) {
      const n = (m[2].match(/-?\d*\.?\d+/g) ?? []).map(Number);
      if (m[1] === 'M') ctx.moveTo(n[0], n[1]);
      else if (m[1] === 'L') ctx.lineTo(n[0], n[1]);
      else if (m[1] === 'C') ctx.bezierCurveTo(n[0], n[1], n[2], n[3], n[4], n[5]);
      else if (m[1] === 'Q') ctx.quadraticCurveTo(n[0], n[1], n[2], n[3]);
      else ctx.closePath();
    }
  };
  // The fallback's eyes: a dark pupil and one glint in each, closed to a dark lid when open < 0.25.
  function fbEyes(ctx, open, look, mood) {
    const [ink, , , , ice] = PAL;
    for (const s of [-1, 1]) {
      const x = s * 3.5, y = -0.6;
      if (open < 0.25) {
        ctx.strokeStyle = ink; ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(x - 2.2, y + 0.4);
        ctx.quadraticCurveTo(x, y + (mood === 'smile' ? -1.6 : 1.3), x + 2.2, y + 0.4); ctx.stroke();
        continue;
      }
      ctx.save(); ctx.translate(x, y); ctx.scale(1, open);
      ctx.beginPath(); ctx.ellipse(0, 0, 2.55, 1.9, 0, 0, TAU); ctx.fillStyle = ice; ctx.fill();
      const px = look[0] * 0.8, py = look[1] * 0.55;
      ctx.beginPath(); ctx.ellipse(px, py, 1.2, 1.5, 0, 0, TAU); ctx.fillStyle = ink; ctx.fill();
      ctx.beginPath(); ctx.ellipse(px - 0.55, py - 0.7, 0.5, 0.5, 0, 0, TAU); ctx.fillStyle = ice; ctx.fill();
      ctx.restore();
    }
  }
  // The fallback's mouth: a small dark shape, curved by the mood.
  function fbMouth(ctx, mood) {
    const [ink] = PAL;
    ctx.fillStyle = ink;
    ctx.beginPath();
    if (mood === 'smile') { ctx.moveTo(-2.2, 5); ctx.quadraticCurveTo(0, 7.4, 2.2, 5); ctx.quadraticCurveTo(0, 6.1, -2.2, 5); }
    else if (mood === 'frown') { ctx.moveTo(-2.2, 6.6); ctx.quadraticCurveTo(0, 4.6, 2.2, 6.6); ctx.quadraticCurveTo(0, 5.9, -2.2, 6.6); }
    else if (mood === 'o') ctx.ellipse(0, 5.9, 1.15, 1.35, 0, 0, TAU);
    else ctx.ellipse(0, 5.8, 1.7, 0.55, 0, 0, TAU);
    ctx.fill();
  }
  // The fallback head, drawn at the origin in a 32-unit space (one unit is k device pixels).
  function simpleHead(ctx, o) {
    const { k, open = 1, look = [0, 0], mood = 'neutral', t = 0 } = o;
    const [ink, deep, mid, lit, ice] = PAL;
    ctx.save(); ctx.scale(k, k);
    ctx.lineJoin = ctx.lineCap = 'round';
    const a0 = ctx.globalAlpha;
    // A bloom of light around the head, so it reads as a projection rather than a sticker.
    const bloom = ctx.createRadialGradient(0, -1, 3, 0, -1, 17);
    bloom.addColorStop(0, fade(lit, 0.3)); bloom.addColorStop(0.6, fade(lit, 0.12)); bloom.addColorStop(1, fade(lit, 0));
    ctx.fillStyle = bloom; ctx.fillRect(-17, -18, 34, 34);
    // The bob of hair behind the face, lit from the top left and outlined in the darkest blue.
    trace(ctx, HAIR);
    const hg = ctx.createLinearGradient(-9, -12, 8, 12);
    hg.addColorStop(0, deep); hg.addColorStop(0.5, ink); hg.addColorStop(1, ink);
    ctx.fillStyle = hg; ctx.fill();
    // A sheen along the hair, so it reads as hair and not as a helmet.
    ctx.save(); trace(ctx, HAIR); ctx.clip();
    const sheen = ctx.createLinearGradient(-11, -12, 1, 4);
    sheen.addColorStop(0, fade(mid, 0.85)); sheen.addColorStop(1, fade(mid, 0));
    ctx.globalAlpha = a0 * 0.55; ctx.fillStyle = sheen; ctx.fillRect(-12, -14, 24, 26);
    ctx.globalAlpha = a0;
    ctx.restore();
    trace(ctx, HAIR);
    ctx.strokeStyle = deep; ctx.lineWidth = 0.6; ctx.stroke();
    // The face: lit at the forehead, deeper toward the chin, like a projection. Deliberately a step below the eyes.
    trace(ctx, FACE);
    const fg = ctx.createLinearGradient(0, -10, 0, 10);
    fg.addColorStop(0, lit); fg.addColorStop(0.45, lit); fg.addColorStop(1, mid);
    ctx.fillStyle = fg; ctx.fill();
    // One soft light over the brow and cheek.
    ctx.save(); trace(ctx, FACE); ctx.clip();
    const bl = ctx.createRadialGradient(-3.6, -4.8, 0.4, -3.6, -4.8, 8.5);
    bl.addColorStop(0, 'rgba(255,255,255,0.42)'); bl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = bl; ctx.fillRect(-9, -11, 18, 22);
    ctx.restore();
    // The fringe, swept across her brow, and the light along the hair's edge.
    trace(ctx, FRINGE);
    const rg = ctx.createLinearGradient(-8, -12, 6, -2);
    rg.addColorStop(0, ink); rg.addColorStop(1, deep);
    ctx.fillStyle = rg; ctx.fill();
    trace(ctx, RIM);
    ctx.strokeStyle = lit; ctx.lineWidth = 0.7; ctx.globalAlpha = a0 * 0.7; ctx.stroke(); ctx.globalAlpha = a0;
    fbEyes(ctx, open, look, mood);
    if (k >= 0.8) fbMouth(ctx, mood);
    // The hologram: scanlines over the whole head and a slow bright sweep down it.
    ctx.save(); trace(ctx, HAIR); ctx.clip();
    const scan = ((t * 3) % 3 + 3) % 3;
    ctx.globalAlpha = a0 * 0.13; ctx.fillStyle = ink;
    for (let y = -16; y < 16; y += 3) ctx.fillRect(-13, y + scan, 26, 0.55);
    const sweep = -16 + (((t * 7) % 32) + 32) % 32;
    ctx.globalAlpha = a0 * 0.2; ctx.fillStyle = ice; ctx.fillRect(-13, sweep, 26, 1.7);
    ctx.restore();
    ctx.restore();
  }

  /**
   * One head of the persona. o: cx, cy its centre; k one unit of the 32-unit icon space in device pixels; sx, sy
   * its squash; rot its tilt; alpha how solid it is; open the eyelids; look the pupil direction; mood 'neutral' |
   * 'smile' | 'frown' | 'o'; t the clock the shimmer runs on; reduce the OS asks for stillness; reveal 0..1 for
   * materialising in from the bottom.
   */
  function head(ctx, o) {
    const { cx, cy, k, sx = 1, sy = 1, rot = 0, alpha = 1, open = 1, look = [0, 0], mood = 'neutral', t = 0, reduce = false, reveal = 1 } = o;
    const S = 32 * k;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(rot); ctx.scale(sx, sy);
    const a0 = (ctx.globalAlpha *= alpha);
    // Materialising: only the part of the projection that has arrived so far is drawn, bright at the line reached.
    const edge = -S * 0.62 + ease(reveal) * S * 1.24;
    if (reveal < 1) { ctx.beginPath(); ctx.rect(-S, -S * 0.7, S * 2, edge + S * 0.7); ctx.clip(); }
    const J = persona();
    if (!J?.body) { simpleHead(ctx, o); ctx.restore(); return; }
    // The persona's own full-quality face, drawn larger than the icon so the head and hair fill it: the 200-unit
    // portrait space maps to 2 * rad device pixels, and the head (about 166 units tall) fills the icon. st.plain
    // switches off the matrix code streams; the pose's face state rides on the same fields the main avatar uses.
    const rad = S * 0.55, s = rad / 100;
    const st = {
      t, mode: null, heard: null, voice: null, act: null, actA: 0, speed: 0, vx: 0, sq: 0,
      open, look, wide: 0, dizzy: 0, sleepy: 0, happy: mood === 'smile' ? 1 : 0,
      mouth: mood === 'frown' || mood === 'o' ? mood : null,
      brow: mood === 'frown' ? 'angry' : null,
      rest: null, feel: null, reduced: reduce, plain: true,
    };
    J.body({ ctx }, 0, -(HEAD_Y[R.look] ?? -17) * s, rad, st);
    // Crop out the body: fade away everything below the chin, so the icon is the head and the hair alone. The cut
    // sits just below the chin and the hair's tucked ends, and the fade completes at the bottom
    // edge even with the work pose's bob.
    const cut = 76 * s, fadeH = S * 0.12;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = a0;
    const cg = ctx.createLinearGradient(0, cut, 0, cut + fadeH);
    cg.addColorStop(0, 'rgba(0,0,0,0)'); cg.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = cg; ctx.fillRect(-S, cut, S * 2, S);
    ctx.globalCompositeOperation = 'source-over';
    // Materialising: the bright line where the projection has reached so far.
    if (reveal < 1) { ctx.globalAlpha = a0 * 0.9; ctx.fillStyle = PAL[4]; ctx.fillRect(-S * 0.36, edge - 0.7, S * 0.72, 1.4); }
    ctx.restore();
  }

  const blinkAt = (T, seed) => ((T + seed * 1.7) % 3.4) < 0.12;

  /** Draws one frame of a mini on a canvas of size x size CSS px. t: seconds in this pose; time: a shared clock. */
  function draw(ctx, { size = 32, dpr = 1, pose = 'work', t = 0, time = 0, glyph = null, vx = 0, vy = 0, squash = 0, reduce = false, seed = 0 } = {}) {
    wearLook(R.look);
    const G = R.glass, S = size * dpr, k = S / 32, T = reduce ? 0 : time;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const css = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // One head, and everything a pose does to it: where it sits, how it is squashed, what its face is doing.
    let cx = S / 2, cy = S / 2, sx = 1, sy = 1, rot = 0, alpha = 1, reveal = 1, mood = 'neutral';
    let open = blinkAt(T, seed) ? 0.1 : 1, look = [0, 0];
    const o = () => ({ cx, cy, k, sx, sy, rot, alpha, reveal, open, look, mood, t: T + seed, reduce });

    if (pose === 'hatch') {
      const u = reduce ? 1 : clamp(t / 0.6, 0, 1);
      if (u < 1) {
        // Three dots of light gathering into the head.
        for (let i = 0; i < 3; i++) {
          const a = (i * TAU) / 3 + t * 6, d = (1 - ease(u)) * S * 0.32;
          ctx.fillStyle = PAL[3 + (i % 2)];
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, (1 + u * 1.4) * k, 0, TAU); ctx.fill();
        }
        return;
      }
      // It assembles: the projection is drawn in from the bottom, bright at the line it has reached.
      const v = reduce ? 1 : clamp((t - 0.6) / 0.45, 0, 1);
      head(ctx, { ...o(), reveal: ease(v), alpha: 0.3 + 0.7 * ease(v) });
      return;
    }
    if (pose === 'fly') {
      // Leaning into its flight and stretched along it, its eyes on where it is going.
      const sp = Math.hypot(vx, vy), stretch = clamp(sp / 1600, 0, 0.35);
      sx = 1 + stretch - squash * 0.2; sy = 1 - stretch * 0.6 + squash * 0.25;
      rot = sp > 1 ? Math.atan2(vy, vx) * 0.3 : 0;
      if (squash < 0) { sx = 1 - squash * 0.35; sy = 1 + squash * 0.3; rot = 0; }
      look = [clamp(vx / 600, -1, 1), clamp(vy / 600, -1, 1)];
      head(ctx, o());
      return;
    }
    if (pose === 'work') {
      cy += Math.sin(T * 2.4 + seed) * 1.2 * dpr; sy = 1 + Math.sin(T * 4.8 + seed) * 0.03; sx = 2 - sy;
      look = [0.3, 0];
      head(ctx, o());
      if (glyph && GLYPHS[glyph]) bits(ctx, GLYPHS[glyph], S - 7 * dpr, 0, Math.max(1, Math.round(dpr)), PAL[4]);
      return;
    }
    if (pose === 'wait') {
      const p = T % 2, hop = !reduce && p < 0.45 ? Math.sin((p / 0.45) * Math.PI) * 4 * dpr : 0;
      if (!reduce && p >= 0.45 && p < 0.6) { sy = 0.86; sx = 1.12; }
      cy -= hop; mood = 'o'; look = [0, -1];
      head(ctx, o());
      // A pixel "?" in a small bubble, top right.
      const px = Math.max(1, Math.round(dpr)), bx = S - 8 * dpr, by = 0;
      ctx.fillStyle = 'rgba(6,19,34,0.95)'; ctx.fillRect(bx - px, by, 7 * px, 9 * px);
      bits(ctx, ASK, bx, by + px, px, PAL[3]);
      return;
    }
    if (pose === 'done') {
      const hop = reduce ? 0 : t < 0.5 ? Math.sin((t / 0.5) * Math.PI) * 5 * dpr : 0;
      if (!reduce && t >= 0.5 && t < 0.62) { sy = 0.86; sx = 1.12; }
      cy -= hop; mood = 'smile'; look = [0, -0.4]; open = t > 0.3 && t < 0.9 ? 0.1 : 1;
      head(ctx, o());
      css();
      // Sparkles, then the pen's tick (agent-cards.js draws the same mark).
      if (!reduce && t < 1.2) for (let i = 0; i < 4; i++) {
        const a = -Math.PI / 2 + (i - 1.5) * 0.9, d = 6 + t * 8, f = clamp(1 - Math.abs(t - 0.5) / 0.6, 0, 1);
        ctx.globalAlpha = f; ctx.fillStyle = i % 2 ? PAL[3] : PAL[4];
        const x = size / 2 + Math.cos(a) * (size * 0.3 + d) - 1, y = size / 2 - 4 + Math.sin(a) * (size * 0.3 + d) - 1;
        ctx.fillRect(x, y - 1, 1, 3); ctx.fillRect(x - 1, y, 3, 1);
      }
      ctx.globalAlpha = 1;
      if (G) G.pen(ctx, [[size - 10, 6], [size - 7.5, 8.5], [size - 3, 2.5]], G.HOT, 2, reduce ? 1 : clamp((t - 0.4) / 0.3, 0, 1));
      return;
    }
    if (pose === 'fail') {
      sx = 1.12; sy = 0.82; cy += 2 * dpr; alpha = 0.92; mood = 'frown'; open = 0.5; look = [0, 1];
      head(ctx, o());
      css();
      if (G) { G.pen(ctx, [[size - 9, 2.5], [size - 3, 8.5]], G.CORAL, 2, reduce ? 1 : clamp(t / 0.15, 0, 1)); G.pen(ctx, [[size - 3, 2.5], [size - 9, 8.5]], G.CORAL, 2, reduce ? 1 : clamp((t - 0.1) / 0.15, 0, 1)); }
      return;
    }
    if (pose === 'stop') {
      const u = reduce ? 1 : clamp(t / 0.45, 0, 1);
      if (u < 1) head(ctx, { ...o(), alpha: 1 - ease(u), sx: sx * (1 - u * 0.35), sy: sy * (1 - u * 0.35) });
      // A poof of dots flying out.
      ctx.globalAlpha = 1 - u;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * TAU + seed, d = (0.2 + ease(u) * 0.5) * S;
        ctx.fillStyle = PAL[3 + (i % 2)];
        ctx.fillRect(Math.round((cx + Math.cos(a) * d) / k) * k, Math.round((cy + Math.sin(a) * d) / k) * k, k, k);
      }
      ctx.globalAlpha = 1;
      return;
    }
    head(ctx, o());
  }

  R.minis = { draw, icon, fileKind, KINDS, GLYPHS: Object.keys(GLYPHS), palette, head };
})();