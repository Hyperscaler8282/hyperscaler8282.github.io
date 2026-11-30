// 롱앤숏 손그림 자동 그리기: 사진을 골라 그림판 캔버스에 펜 획으로 그린다. 보내기는 누르지 않음.
// 사용: 손그림 창을 열고 북마크 실행 → 사진 선택. window.__photoPaint.run(이미지URL) 로도 실행 가능.
(() => {
  if (window.__photoPaint?.busy) return alert('이미 그리는 중이에요');
  const N = 390;            // 캔버스 실제 해상도, 1px 줄 단위
  // 색 수: 색 선택기가 정확한 색을 받아서 많을수록 사진에 가깝지만, 획이 늘어 느려짐(128색 ≈ 3분)
  const K = window.__photoPaintK || 128;
  const PEN_V = 1;          // 펜 굵기 슬라이더 최솟값(약 1.5px)
  const $ = s => document.querySelector(s);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const cv = () => [...document.querySelectorAll('canvas')].find(c => c.width === 390 && c.height === 390);

  // ── 진행 표시 / 중지 버튼
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;background:#222;color:#fff;padding:10px 14px;border-radius:10px;font:13px sans-serif;box-shadow:0 2px 8px #0008';
  const msg = document.createElement('span'), stop = document.createElement('button');
  stop.textContent = '중지'; stop.style.cssText = 'margin-left:10px;padding:2px 8px';
  let stopped = false;
  // 끝나면 알림을 닫기 전까지 남겨 둠(놓치지 않게)
  const finish = (t, bg) => { say(t); box.style.background = bg; stop.textContent = '닫기'; stop.onclick = () => box.remove(); };
  const start = () => { box.style.background = '#222'; stop.textContent = '중지'; stop.onclick = () => { stopped = true; }; document.body.append(box); };
  box.append(msg, stop);
  const say = t => { msg.textContent = t; };

  // ── 이미지 → N×N 흰 바탕에 비율 유지해 넣기 → N×N 픽셀
  const loadPixels = src => new Promise((ok, no) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = N;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = '#fff'; x.fillRect(0, 0, N, N);
      const s = N / Math.max(im.width, im.height), w = im.width * s, h = im.height * s;
      x.imageSmoothingQuality = 'high'; x.drawImage(im, (N - w) / 2, (N - h) / 2, w, h);
      ok(x.getImageData(0, 0, N, N).data);
    };
    im.onerror = no; im.src = src;
  });

  // ── k-means 색 줄이기 (k-means++ 비슷하게 시작점 분산)
  const kmeans = (px, idx, K) => {
    const d2 = (i, c) => (px[i*4]-c[0])**2 + (px[i*4+1]-c[1])**2 + (px[i*4+2]-c[2])**2;
    const C = [[...px.slice(idx[0]*4, idx[0]*4+3)]];
    const best = new Float64Array(idx.length).fill(Infinity);
    while (C.length < Math.min(K, idx.length)) {        // 가장 먼 점을 다음 중심으로
      let far = 0, fi = 0;
      idx.forEach((i, j) => { best[j] = Math.min(best[j], d2(i, C[C.length-1])); if (best[j] > far) { far = best[j]; fi = i; } });
      if (far < 50) break;
      C.push([...px.slice(fi*4, fi*4+3)]);
    }
    const lab = new Int32Array(idx.length);
    for (let it = 0; it < 8; it++) {
      const S = C.map(() => [0, 0, 0, 0]);
      idx.forEach((i, j) => { let b = 0, bd = Infinity; C.forEach((c, k) => { const d = d2(i, c); if (d < bd) { bd = d; b = k; } }); lab[j] = b; S[b][0] += px[i*4]; S[b][1] += px[i*4+1]; S[b][2] += px[i*4+2]; S[b][3]++; });
      S.forEach((s, k) => { if (s[3]) C[k] = [s[0]/s[3], s[1]/s[3], s[2]/s[3]]; });
    }
    return { C: C.map(c => c.map(Math.round)), lab };
  };

  // 획 계획. 그림판은 획 하나 끝날 때마다 전체 획 목록을 복사해서(획 수² 만큼 느려짐) 획 수를 줄여야 함.
  // 넓은 색부터 칠하고, 각 색의 획은 "아직 안 칠한(나중 색) 픽셀" 위로는 지나가도 됨(나중에 덮이니까).
  // 그래서 같은 색 구간들을 그 위로 이어 한 획으로 만든다. 반환: order(색 순서), strokes[색] = [[x,y],...] 목록
  const planStrokes = (lab, C) => {
    const cnt = new Int32Array(C.length); lab.forEach(k => cnt[k]++);
    const order = C.map((_, k) => k).filter(k => cnt[k]).sort((a, b) => cnt[b] - cnt[a]);
    const rank = new Int32Array(C.length); order.forEach((k, p) => { rank[k] = p; });
    const R = lab.map(k => rank[k]), nb = new Int32Array(N * (N + 1)), strokes = [];
    for (let p = 0; p < order.length; p++) {
      const k = order[p], out = [];
      for (let y = 0; y < N; y++) { let s = 0; nb[y*(N+1)] = 0; for (let x = 0; x < N; x++) { s += R[y*N+x] < p; nb[y*(N+1)+x+1] = s; } }
      const ok = (y, x0, x1) => { if (x0 > x1) [x0, x1] = [x1, x0]; return nb[y*(N+1)+x1+1] - nb[y*(N+1)+x0] === 0; };
      let prev = [];
      for (let y = 0; y < N; y++) {
        const segs = []; let a = -1, e = -1;
        for (let x = 0; x < N; x++) if (lab[y*N+x] === k) {
          if (a < 0) a = e = x; else if (x === e + 1 || ok(y, e + 1, x - 1)) e = x; else { segs.push([a, e]); a = e = x; }
        }
        if (a >= 0) segs.push([a, e]);
        const cur = [], used = new Uint8Array(prev.length);
        for (const [a, b] of segs) {
          let st = null;
          for (let j = 0; j < prev.length && !st; j++) {
            if (used[j]) continue; const c = prev[j].x;
            if (R[y*N+c] < p) continue;
            if (ok(y, c, a)) { st = prev[j].pts; st.push([c, y], [a, y], [b, y]); cur.push({ pts: st, x: b }); used[j] = 1; }
            else if (ok(y, c, b)) { st = prev[j].pts; st.push([c, y], [b, y], [a, y]); cur.push({ pts: st, x: a }); used[j] = 1; }
          }
          if (!st) { st = a === b ? [[a, y]] : [[a, y], [b, y]]; out.push(st); cur.push({ pts: st, x: b }); }
        }
        prev = cur;
      }
      strokes.push(out);
    }
    return { order, strokes };
  };

  // ── 그림판 조작
  const fire = (el, t, cx, cy, buttons = 1) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons }));
  const tapAt = (el, fx, fy) => { const r = el.getBoundingClientRect(), X = r.x + r.width*fx, Y = r.y + r.height*fy;
    fire(el, 'pointerdown', X, Y); el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: X, clientY: Y, buttons: 1 }));
    fire(window, 'pointerup', X, Y, 0); el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: X, clientY: Y, pointerId: 1 })); window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: X, clientY: Y })); };
  const openPicker = async () => {
    if ($('.cp-sv')) return;
    const pen = [...document.querySelectorAll('button.pt')].find(b => (b.getAttribute('aria-label') || b.title || b.textContent).includes('펜') && !(b.getAttribute('aria-label') || '').includes('형광'));
    if (!$('.sec-colors')) { pen?.click(); await wait(500); }
    const panel = $('.sec-colors')?.getBoundingClientRect();              // 색 페이지가 여러 장: 지금 보이는 무지개 버튼
    const rb = [...document.querySelectorAll('.sw.rainbow')].find(b => { const r = b.getBoundingClientRect(); return r.width && panel && r.x >= panel.x - 1 && r.right <= panel.right + 1; });
    rb?.click(); await wait(500);
    if (!$('.cp-sv')) throw new Error('펜 색 선택 창(무지개 색 버튼)을 못 열었어요');
  };
  const setRange = (sel, v) => { const sl = $(sel); if (!sl) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(sl, v);
    sl.dispatchEvent(new Event('input', { bubbles: true })); sl.dispatchEvent(new Event('change', { bubbles: true })); };
  const setWidth = v => { setRange('input[type=range]:not(.alpha)', v); setRange('input[type=range].alpha', 100); };  // 불투명도 100
  const hsv = ([r, g, b]) => { r/=255; g/=255; b/=255; const mx = Math.max(r,g,b), d = mx - Math.min(r,g,b); let h = 0;
    if (d) { h = mx === r ? ((g-b)/d) % 6 : mx === g ? (b-r)/d + 2 : (r-g)/d + 4; h /= 6; if (h < 0) h += 1; } return [h, mx ? d/mx : 0, mx]; };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // 펜 설정 창이 캔버스를 덮으니 그리는 동안 투명하게(스크립트로 누르는 건 그대로 됨)
  const hidePanel = on => ['.sheet', '.sheet-scrim'].forEach(s => { const e = $(s); if (e) { e.style.opacity = on ? '0' : ''; e.style.pointerEvents = on ? 'none' : ''; } });
  const pick = async rgb => { const [h, s, v] = hsv(rgb);
    if (!$('.cp-sv')) { await openPicker(); setWidth(PEN_V); }   // 색 창이 닫혔으면 다시 열기
    hidePanel(true);
    if (s > 0.02) { tapAt($('.cp-hue'), clamp(h, 0.005, 0.995), 0.5); await wait(15); }
    tapAt($('.cp-sv'), clamp(s, 0.003, 0.997), clamp(1 - v, 0.003, 0.997)); await wait(15); };
  // 획 끝을 pointerup 대신 pointercancel로: 앱이 pointerup마다 되돌리기 스냅샷(~20ms)을 찍어서.
  // cancel 획도 그림에 그대로 남음(되돌리기/다시실행 후에도 유지 확인). 마지막 한 획만 pointerup으로 확정.
  const drawStrokes = async (list, last) => {
    const c = cv(); if (!c) throw new Error('손그림 창이 닫혔어요');
    const r = c.getBoundingClientRect(), f = r.width / N, P = ([x, y]) => [r.x + (x + 0.5) * f, r.y + (y + 0.5) * f];
    for (let i = 0; i < list.length; i++) {
      const pts = list[i].map(P);
      fire(c, 'pointerdown', ...pts[0]);
      for (let j = 1; j < pts.length; j++) fire(c, 'pointermove', ...pts[j]);
      fire(c, last && i === list.length - 1 ? 'pointerup' : 'pointercancel', ...pts[pts.length - 1], 0);
      if (i % 200 === 199) { await wait(0); if (stopped) throw new Error('중지함'); }
    }
  };
  const paint = async (C, plan) => {
    const total = plan.strokes.reduce((a, s) => a + s.length, 0); let done = 0;
    for (let n = 0; n < plan.order.length; n++) {
      if (stopped) throw new Error('중지함');
      say(`그리는 중 ${Math.floor(done / total * 100)}% (${n + 1}/${plan.order.length}색)`);
      await pick(C[plan.order[n]]); await drawStrokes(plan.strokes[n], n === plan.order.length - 1);
      done += plan.strokes[n].length; await wait(0);
    }
  };

  const run = async src => {
    if (!cv()) throw new Error('먼저 채팅의 손그림 창을 열어 주세요');
    window.__photoPaint.busy = true; start(); stopped = false;
    try {
      say('사진 분석 중…');
      const px = await loadPixels(src), all = [...Array(N*N).keys()];
      const { C } = kmeans(px, all.filter((_, i) => i % 5 === 0), K);   // 표본으로 색 중심 계산
      const cache = new Map();                                            // 15비트 색 → 가장 가까운 팔레트
      const near = (r, g, b) => { const key = (r >> 3) << 10 | (g >> 3) << 5 | (b >> 3); let k = cache.get(key);
        if (k === undefined) { let bd = Infinity; C.forEach((c, j) => { const d = (r-c[0])**2 + (g-c[1])**2 + (b-c[2])**2; if (d < bd) { bd = d; k = j; } }); cache.set(key, k); } return k; };
      const lab = new Int32Array(N*N); for (let i = 0; i < N*N; i++) lab[i] = near(px[i*4], px[i*4+1], px[i*4+2]);
      await wait(0); const plan = planStrokes(lab, C);
      await openPicker(); setWidth(PEN_V);
      await paint(C, plan);
      finish('✅ 완성! 확인 후 직접 보내기를 눌러 주세요', '#1f7a3a');
    } catch (e) { finish('⛔ 멈춤: ' + e.message, '#8a2b2b'); throw e; }
    finally { window.__photoPaint.busy = false; hidePanel(false); $('.sh-x')?.click(); }  // 펜 창 닫아 결과 보이게
  };

  window.__photoPaint = { run, busy: false };
  if (window.__photoPaintNoPrompt) return;
  if (!cv()) return alert('먼저 채팅 아래 붓 아이콘(손그림)을 눌러 그림판을 열어 주세요');
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = () => { const f = inp.files[0]; if (f) run(URL.createObjectURL(f)).catch(() => {}); };
  inp.click();
})();
