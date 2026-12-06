/* lab-kit.js — shared helpers for the light lab pages.
   Gives: window.L / window.TX (bilingual text), Lab.$ / esc / rnd / pick / shuffle,
   Lab.onLang(fn) (re-render on language change), Lab.init({title, onTab}) (language buttons,
   tabs with #pN hash), Lab.quiz(QZ) (one-question-at-a-time quiz into #quizbox),
   Lab.fit(canvas, W, H) (HiDPI canvas sized to its box, returns a 2D context in W×H units). */
(function(){
  let LANG = 'zh';
  const L = (zh, en) => LANG === 'en' ? en : zh;
  const TX = v => Array.isArray(v) ? L(v[0], v[1]) : (v ?? '');
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const rnd = n => Math.floor(Math.random() * n);
  const pick = a => a[rnd(a.length)];
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--){ const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const subs = [];
  const onLang = fn => { subs.push(fn); };
  function apply(){
    document.documentElement.dataset.lang = LANG;
    document.documentElement.lang = LANG === 'en' ? 'en' : 'zh-CN';
    document.querySelectorAll('.lang button').forEach(b => b.classList.toggle('sel', b.dataset.l === LANG));
    subs.forEach(f => { try { f(); } catch(e){ console.error(e); } });
  }
  function init(opts = {}){
    let saved = null; try { saved = localStorage.getItem('ccna-lang'); } catch(e){}
    LANG = saved || ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en');
    document.querySelectorAll('.lang button').forEach(b => b.onclick = () => { LANG = b.dataset.l; try { localStorage.setItem('ccna-lang', LANG); } catch(e){} apply(); });
    const tabs = document.querySelectorAll('#tabs .tab');
    const show = id => {
      tabs.forEach(x => x.classList.toggle('sel', x.dataset.p === id));
      document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === id));
      opts.onTab && opts.onTab(id);
    };
    tabs.forEach(b => b.onclick = () => { show(b.dataset.p); try { history.replaceState(null, '', '#' + b.dataset.p); } catch(e){} });
    if (opts.title) onLang(() => { document.title = TX(opts.title); });
    apply();
    const h = (location.hash || '').slice(1);
    if (h && document.getElementById(h) && document.getElementById(h).classList.contains('pane')) show(h);
  }
  function quiz(QZ){
    const box = $('quizbox'); if (!box) return;
    let qi = 0, sc = { r:0, n:0 }, done = false, ord = [];
    function render(){
      const n = QZ.length, Q = QZ[qi];
      if (!ord.length) ord = shuffle(Q.o.map((_, i) => i));
      box.innerHTML = `<h3>🎲 ${L(`总测验（一次一题，${n} 题）`, `Final quiz (one at a time, ${n} questions)`)} <span class="score">${sc.n ? `${sc.r} / ${sc.n}` : ''}</span></h3>
        <div class="q">${qi + 1}. ${TX(Q.q)}</div><div class="opts">${ord.map(i => `<button class="opt b" data-i="${i}">${esc(TX(Q.o[i]))}</button>`).join('')}</div><div class="qw"></div>
        <div class="row"><button class="b sel qn" ${done ? '' : 'disabled'}>${qi === n - 1 && done ? L(`做完了：${sc.r} / ${n}。再来一遍`, `Done: ${sc.r} / ${n}. Start over`) : L('下一题 →', 'Next →')}</button></div>`;
      box.querySelectorAll('.opt').forEach(b => b.onclick = () => {
        if (done) return; done = true; const ok = +b.dataset.i === Q.a; sc.n++; if (ok) sc.r++;
        render();
        const bb = box.querySelector(`.opt[data-i="${b.dataset.i}"]`); bb.classList.add(ok ? 'right' : 'wrong');
        if (!ok) box.querySelector(`.opt[data-i="${Q.a}"]`).classList.add('right');
        box.querySelector('.qw').innerHTML = `<div class="why"><span class="${ok ? 'ok' : 'no'}">${ok ? '✓' : '✕'}</span> ${TX(Q.w)}</div>`;
      });
      box.querySelector('.qn').onclick = () => { if (qi === n - 1){ qi = 0; sc = { r:0, n:0 }; } else qi++; done = false; ord = []; render(); };
      if (done){ box.querySelectorAll('.opt').forEach(b => { if (+b.dataset.i === Q.a) b.classList.add('right'); }); }
    }
    onLang(render);
  }
  function fit(cv, W, H){
    const cw = cv.clientWidth || 800, dpr = window.devicePixelRatio || 1, sc = cw / W, need = Math.round(cw * dpr);
    if (cv.width !== need || cv.dataset.h != H){ cv.width = need; cv.height = Math.round(H * sc * dpr); cv.style.height = H * sc + 'px'; cv.dataset.h = H; }
    const c = cv.getContext('2d'); c.setTransform(sc * dpr, 0, 0, sc * dpr, 0, 0); c.textBaseline = 'middle';
    c.fillStyle = '#F6F6F4'; c.fillRect(0, 0, W, H);
    return c;
  }
  // small drawing helpers in the editorial style
  const draw = {
    font:(c, size, w = 600, mono = false) => { c.font = `${w} ${size}px ${mono ? '"JetBrains Mono", monospace' : 'Inter, "Noto Sans SC", sans-serif'}`; },
    text:(c, s, x, y, size = 13, color = '#141414', align = 'center', w = 600, mono = false) => { draw.font(c, size, w, mono); c.fillStyle = color; c.textAlign = align; c.fillText(s, x, y); },
    box:(c, x, y, w, h, fill = '#fff', stroke = '#141414', lw = 2) => { c.fillStyle = fill; c.fillRect(x - w / 2, y - h / 2, w, h); if (stroke){ c.strokeStyle = stroke; c.lineWidth = lw; c.strokeRect(x - w / 2, y - h / 2, w, h); } },
    line:(c, x1, y1, x2, y2, color = '#141414', lw = 2, dash) => { c.save(); c.strokeStyle = color; c.lineWidth = lw; if (dash) c.setLineDash(dash); c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); c.restore(); },
    dot:(c, x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); },
  };
  window.L = L; window.TX = TX;
  window.Lab = { $, esc, rnd, pick, shuffle, onLang, init, quiz, fit, draw, get lang(){ return LANG; } };
})();
