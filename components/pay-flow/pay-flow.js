/* 付款流程 · Figma「下单链路 · 支付状态（胡大饭馆）」5a–5d，作品集 P16b
 *
 * 流程：下单浮层「去下单」→ <amap-pay-loading> 正在创建订单（约 1s）→ 支付中 请稍候（2s，加载圈转 2 圈）
 *      → <amap-pay-success> 购买成功浮层（自底部上滑 400ms）→ 点 × → 浮层缩成 <amap-order-bubble> 停在右侧
 *      「查看导航」→ <amap-walk-nav> 步行引导（退出后同样落到悬浮入口）；「查看订单」→ <amap-order-detail> 订单详情（返回回到原处）
 *
 * <amap-pay-loading>     run(steps) / done()
 * <amap-pay-success>     .data = PayFlow.fromSheet(...)；mode = 'success' | 'voucher'（从悬浮入口再打开时只看券码）
 *                        show() / collapseTo({ x, y, size })
 *                        事件 pay-close · pay-navigate · pay-view-order · pay-reserve · pay-copy
 * <amap-order-bubble>    .data = 同上；enter() / leave()；可拖动，松手吸附左右边缘；点开小卡片
 *                        事件 bubble-open · bubble-voucher · bubble-view-order
 * <amap-order-detail>    .data = 同上；open() / close()；事件 detail-back · detail-navigate · pay-copy
 * <amap-walk-nav>        .data = 同上；open() / close()；事件 walk-exit
 * PayFlow.fromSheet(sheet, card, base)：从用户点开的那张卡和浮层里选中的那条优惠，生成成功页数据
 */
(() => {
  const fire = (el, type, detail) => el.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const r1 = (n) => Math.round(n * 100) / 100;
  const yuan = (n) => (Number.isInteger(r1(n)) ? String(r1(n)) : r1(n).toFixed(r1(n) * 10 % 1 ? 2 : 1));

  const ICON = {
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    turn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V4M5 10l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1l10 10M11 1L1 11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="currentColor"/><path class="pf-check__mark" d="M7 12.4l3.4 3.4L17.2 9" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  /* ── 示意二维码：按券码做种子，三个定位角 + 随机模块（只用于演示） ── */
  function qrSvg(seed) {
    const N = 25;
    let s = [...String(seed)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const rnd = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const finder = (x, y) => {
      const corner = (x < 7 && y < 7) || (x >= N - 7 && y < 7) || (x < 7 && y >= N - 7);
      if (!corner) return null;
      const lx = x < 7 ? x : x - (N - 7), ly = y < 7 ? y : y - (N - 7);
      return lx === 0 || lx === 6 || ly === 0 || ly === 6 || (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4);
    };
    const sep = (x, y) => (x === 7 && (y < 8 || y >= N - 8)) || (y === 7 && (x < 8 || x >= N - 8)) || (x === N - 8 && y < 8) || (y === N - 8 && x < 8);
    let d = '';
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const f = finder(x, y);
      const on = f !== null ? f : sep(x, y) ? false : rnd() < 0.5;
      if (on) d += `M${x} ${y}h1v1h-1z`;
    }
    return `<svg viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges" role="img" aria-label="券码二维码（示意）"><path d="${d}" fill="var(--color-text-primary)"/></svg>`;
  }

  /* ── 数据：从点开的卡 + 浮层里选中的那条生成 ── */
  function fromSheet(sheet, card = {}, base = '') {
    const c = card.c || {};
    const kind = sheet.dataset.order || 'restaurant';
    const opts = sheet.querySelector('amap-order-options[kind="set"], amap-order-options[kind="ticket"]');
    const picked = opts?.items?.[opts.selected];
    const item = kind === 'quick'
      ? sheet.querySelector('amap-order-item')?.getAttribute('name')
      : String(picked?.name || sheet.querySelector('amap-order-set-detail')?.getAttribute('name') || '').replace(/\n/g, '');
    const f = sheet.querySelector('amap-order-footer');
    const price = Number(f?.getAttribute('price') || 0);
    const original = Number(f?.getAttribute('original') || price);
    const qty = Number(sheet._qty ?? sheet.querySelector('amap-order-quantity')?.getAttribute('value') ?? 1) || 1;
    const digits = String(Date.now()).slice(-8) + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    const img = c.img ? base + c.img : (picked?.detail?.image || '');
    return {
      kind, shop: sheet.getAttribute('heading') || c.t || '', item: item || '', qty,
      price, saved: Math.max(0, r1(original - price)), free: price === 0,
      dist: c.d ? `距你 ${String(c.d).replace(/^距您\s*/, '')}` : '',
      code: digits.replace(/(\d{4})(?=\d)/g, '$1 '),
      pickup: `A${String(100 + Math.floor(Math.random() * 400))}`,
      image: img,
      orderNo: `${new Date().getFullYear()}${String(Date.now()).slice(-10)}${Math.floor(Math.random() * 90 + 10)}`,
      paidAt: Date.now(),
    };
  }

  /* ───────── 加载 Toast ───────── */
  class AmapPayLoading extends HTMLElement {
    connectedCallback() {
      if (this._built) return;
      this._built = true;
      this.innerHTML = `<div class="pf-dim"></div>
        <div class="pf-toast" role="status" aria-live="polite"><span class="pf-spin" aria-hidden="true"></span><span class="pf-toast__text"></span></div>`;
    }
    /** steps: [{ text, ms }]；文案之间短暂淡出再换，避免跳字 */
    async run(steps) {
      const t = this.querySelector('.pf-toast__text');
      t.textContent = steps[0]?.text || '';
      requestAnimationFrame(() => { this.dataset.state = 'in'; });
      for (let i = 0; i < steps.length; i++) {
        if (i) { t.classList.add('is-swap'); await wait(120); t.textContent = steps[i].text; t.classList.remove('is-swap'); }
        await wait(reduce() ? 300 : steps[i].ms);
      }
    }
    async done() { this.dataset.state = 'out'; await wait(160); this.remove(); }
  }

  /* ───────── 购买成功浮层 ───────── */
  class AmapPaySuccess extends HTMLElement {
    set data(d) { this._d = d; }
    get data() { return this._d; }
    connectedCallback() { if (!this._built) this.build(); }

    build() {
      this._built = true;
      const d = this._d || {};
      const quick = d.kind === 'quick', scenic = d.kind === 'scenic';
      const voucher = this.getAttribute('mode') === 'voucher';   // 从悬浮入口「查看券码」再打开：只出示券码
      const title = voucher ? (quick ? '出示取餐码' : '出示券码') : d.free ? '领取成功' : '购买成功';
      const sub = voucher ? esc(d.shop) : d.saved > 0 ? `平台为你节省 <b class="pf-save">¥0</b>` : (d.free ? '已放入卡包，到店出示券码即可' : '订单已支付');
      const use = quick ? ['1 份待取餐', '到店出示取餐码'] : scenic ? [`${d.qty} 张待使用`, '入园时出示二维码'] : [`${d.qty} 份待使用`, '提醒商家用高德团购核销'];
      const id = `pf-t-${Math.random().toString(36).slice(2, 7)}`;
      this.innerHTML = `
        <div class="pf-scrim" aria-hidden="true"></div>
        <section class="pf-sheet" role="dialog" aria-modal="true" aria-labelledby="${id}" tabindex="-1">
          <button type="button" class="pf-close" aria-label="关闭">${ICON.close}</button>
          <header class="pf-head">
            <h2 id="${id}">${voucher ? '' : `<span class="pf-check">${ICON.check}</span>`}${title}</h2>
            <p>${sub}</p>
          </header>
          ${d.kind === 'restaurant' && !voucher ? `
          <div class="pf-card pf-seat">
            <div class="pf-seat__text"><h3>提前订座</h3><p>提前预订不等位</p></div>
            <button type="button" class="pf-btn" data-act="reserve">立即预订</button>
          </div>` : ''}
          <div class="pf-card pf-voucher">
            <h3>${esc(d.item)}</h3>
            <p class="pf-voucher__use"><b>${esc(use[0])}</b><i aria-hidden="true"></i>${esc(use[1])}</p>
            ${quick ? `<div class="pf-pickup" aria-label="取餐码 ${esc(d.pickup)}">${esc(d.pickup)}</div>` : `<div class="pf-qr">${qrSvg(d.code)}</div>`}
            <p class="pf-code">${quick ? `取餐码：${esc(d.pickup)}` : `券码：${esc(d.code)}`}<button type="button" class="pf-copy" data-act="copy">复制</button></p>
          </div>
          <footer class="pf-bar">
            <button type="button" class="pf-btn pf-btn--ghost" data-act="order">查看订单</button>
            ${voucher ? '' : '<button type="button" class="pf-btn pf-btn--primary" data-act="nav">查看导航</button>'}
          </footer>
          <div class="pf-mini-toast" aria-live="polite"></div>
        </section>`;

      this.querySelector('.pf-close').addEventListener('click', () => fire(this, 'pay-close', { via: 'close' }));
      this.querySelector('.pf-scrim').addEventListener('click', (e) => e.stopPropagation());   // 点遮罩不关闭，与下单浮层一致
      this.addEventListener('keydown', (e) => { if (e.key === 'Escape') fire(this, 'pay-close', { via: 'escape' }); });
      this.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => this.act(b.dataset.act)));
    }

    act(a) {
      const d = this._d || {};
      if (a === 'nav') fire(this, 'pay-navigate', { shop: d.shop, dist: d.dist });
      if (a === 'order') fire(this, 'pay-view-order', { shop: d.shop, item: d.item });
      if (a === 'reserve') { fire(this, 'pay-reserve', { shop: d.shop }); this.toast('订座 · Demo 未接入'); }
      if (a === 'copy') {
        const text = (d.kind === 'quick' ? d.pickup : d.code).replace(/\s/g, '');
        navigator.clipboard?.writeText(text).catch(() => {});
        fire(this, 'pay-copy', { code: text });
        this.toast(d.kind === 'quick' ? '取餐码已复制' : '券码已复制');
      }
    }

    toast(msg) {
      const t = this.querySelector('.pf-mini-toast');
      t.textContent = msg;
      t.classList.add('is-on');
      clearTimeout(this._tt);
      this._tt = setTimeout(() => t.classList.remove('is-on'), 1400);
    }

    /** 遮罩直接接住加载遮罩（不闪），面板自底部上滑；节省金额从 0 滚到实际值 */
    show() {
      requestAnimationFrame(() => {
        this.dataset.state = 'open';
        this.querySelector('.pf-sheet').focus({ preventScroll: true });
      });
      const el = this.querySelector('.pf-save');
      const to = this._d?.saved || 0;
      if (!el) return;
      if (reduce()) { el.textContent = `¥${yuan(to)}`; return; }
      const t0 = performance.now() + 420, dur = 620;
      const step = (now) => {
        const k = Math.min(1, Math.max(0, (now - t0) / dur));
        const v = to * (1 - Math.pow(1 - k, 3));
        el.textContent = `¥${k < 1 ? Math.round(v) : yuan(to)}`;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    /** 面板沿弧线缩到悬浮入口的位置（坐标为手机屏幕内的未缩放坐标） */
    async collapseTo({ x, y, size }) {
      const sheet = this.querySelector('.pf-sheet');
      this.dataset.state = 'collapsing';
      const w = sheet.offsetWidth, h = sheet.offsetHeight, top = sheet.offsetTop;
      const dx = x - size / 2, dy = y - size / 2 - top;
      const sx = size / w, sy = size / h;
      this.querySelector('.pf-scrim').style.opacity = '0';
      if (reduce() || !sheet.animate) { await wait(1); return; }
      const anim = sheet.animate([
        { transform: 'translate(0,0) scale(1,1)', borderRadius: '16px 16px 0 0', opacity: 1 },
        { offset: 0.55, transform: `translate(${dx * 0.45}px, ${dy * 0.82}px) scale(${(1 + sx) / 2.6}, ${(1 + sy) / 2.2})`, borderRadius: '40px', opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, borderRadius: '50%', opacity: 0.6 },
      ], { duration: 560, easing: 'cubic-bezier(0.45, 0, 0.2, 1)', fill: 'forwards' });
      await anim.finished.catch(() => {});
    }
  }

  /* ───────── 订单悬浮入口 ───────── */
  const EDGE = 12, SIZE = 60, PHONE_W = 402, MIN_Y = 110, MAX_Y = 874 - 150;
  class AmapOrderBubble extends HTMLElement {
    set data(d) { this._d = d; }
    connectedCallback() { if (!this._built) this.build(); }

    build() {
      this._built = true;
      const d = this._d || {};
      this.dataset.side = 'right';
      this.place(PHONE_W - EDGE - SIZE, 470);
      const code = d.kind === 'quick' ? `取餐码 ${d.pickup}` : `券码 ${d.code}`;
      this.innerHTML = `
        <button type="button" class="pf-orb" aria-label="${esc(d.shop)} 订单待使用，点开查看" aria-expanded="false">
          <span class="pf-orb__ring">${d.image ? `<img src="${esc(d.image)}" alt="" draggable="false">` : '<span></span>'}</span>
          <span class="pf-orb__tag">${d.kind === 'quick' ? '待取餐' : '待使用'}</span>
        </button>
        <div class="pf-pop" role="dialog" aria-label="订单">
          <h3>${esc(d.shop)}</h3>
          <p>${esc(d.item)}</p>
          <p class="pf-pop__code">${esc(code)}</p>
          ${d.dist ? `<p>${esc(d.dist)}</p>` : ''}
          <div class="pf-pop__row">
            <button type="button" class="pf-pop__btn pf-pop__btn--ghost" data-act="order">查看订单</button>
            <button type="button" class="pf-pop__btn pf-pop__btn--primary" data-act="voucher">${d.kind === 'quick' ? '查看取餐码' : '查看券码'}</button>
          </div>
        </div>`;
      this.bindDrag();
      this.querySelector('[data-act="voucher"]').addEventListener('click', () => { this.pop(false); fire(this, 'bubble-voucher', { shop: d.shop }); });
      this.querySelector('[data-act="order"]').addEventListener('click', () => { this.pop(false); fire(this, 'bubble-view-order', { shop: d.shop }); });
      this._outside = (e) => { if (this.hasAttribute('data-pop') && !this.contains(e.target)) this.pop(false); };
      document.addEventListener('pointerdown', this._outside);
    }
    disconnectedCallback() { document.removeEventListener('pointerdown', this._outside); }

    /** 收缩动画的落点（悬浮圆的中心） */
    anchor() { return { x: this._x + SIZE / 2, y: this._y + SIZE / 2, size: SIZE }; }
    place(x, y) { this._x = x; this._y = y; this.style.left = `${x}px`; this.style.top = `${y}px`; }

    enter() {
      this.dataset.state = 'enter';
      setTimeout(() => { if (this.dataset.state === 'enter') this.dataset.state = 'idle'; }, 900);
    }
    async leave() { this.pop(false); this.dataset.state = 'leave'; await wait(reduce() ? 1 : 260); this.remove(); }

    pop(on) {
      this.toggleAttribute('data-pop', on);
      this.querySelector('.pf-orb').setAttribute('aria-expanded', String(on));
      if (on) fire(this, 'bubble-open', { shop: this._d?.shop });
    }

    /** 拖动：移动超过 6px 才算拖；松手吸附到更近的左右边缘；否则当作点击 */
    bindDrag() {
      const orb = this.querySelector('.pf-orb');
      let start = null;
      const scale = () => (this.parentElement?.getBoundingClientRect().width || PHONE_W) / PHONE_W;   // 手机被整体缩放时换算坐标
      orb.addEventListener('dragstart', (e) => e.preventDefault());   // 图片默认可拖，会打断指针拖动
      orb.addEventListener('pointerdown', (e) => {
        start = { px: e.clientX, py: e.clientY, x: this._x, y: this._y, moved: false };
        orb.setPointerCapture(e.pointerId);
        this.classList.remove('is-snapping');
      });
      orb.addEventListener('pointermove', (e) => {
        if (!start) return;
        const k = scale();
        const dx = (e.clientX - start.px) / k, dy = (e.clientY - start.py) / k;
        if (!start.moved && Math.hypot(dx, dy) < 6) return;
        if (!start.moved) { start.moved = true; this.pop(false); }
        this.place(Math.min(PHONE_W - SIZE, Math.max(0, start.x + dx)), Math.min(MAX_Y, Math.max(MIN_Y, start.y + dy)));
      });
      const end = () => {
        if (!start) return;
        const moved = start.moved;
        start = null;
        if (!moved) { this.pop(!this.hasAttribute('data-pop')); return; }
        const right = this._x + SIZE / 2 > PHONE_W / 2;
        this.dataset.side = right ? 'right' : 'left';
        this.classList.add('is-snapping');
        this.place(right ? PHONE_W - EDGE - SIZE : EDGE, this._y);
      };
      orb.addEventListener('pointerup', end);
      orb.addEventListener('pointercancel', end);
      orb.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.pop(false); });
      orb.addEventListener('click', (e) => { if (e.detail === 0) this.pop(!this.hasAttribute('data-pop')); });   // 键盘 Enter / 空格
    }
  }

  /* ───────── 订单详情（Demo：自右侧推入，返回回到原处） ───────── */
  const pad = (n) => String(n).padStart(2, '0');
  const fmtTime = (t) => { const x = new Date(t); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}`; };
  const fmtDate = (t) => { const x = new Date(t); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
  const metres = (dist) => { const m = String(dist || '').match(/(\d+(?:\.\d+)?)\s*(公里|km|米|m)?/i); if (!m) return 80; const v = Number(m[1]) * (/公里|km/i.test(m[2] || '') ? 1000 : 1); return /</.test(dist) ? Math.round(v * 0.8) : Math.round(v); };

  class AmapOrderDetail extends HTMLElement {
    set data(d) { this._d = d; }
    connectedCallback() { if (!this._built) this.build(); }
    build() {
      this._built = true;
      const d = this._d || {};
      const quick = d.kind === 'quick';
      const paid = d.paidAt || Date.now();
      const id = `pf-od-${Math.random().toString(36).slice(2, 7)}`;
      const row = (k, v) => `<div class="pf-od__row"><dt>${k}</dt><dd>${v}</dd></div>`;
      this.innerHTML = `
        <section class="pf-page" role="dialog" aria-modal="true" aria-labelledby="${id}" tabindex="-1">
          <header class="pf-page__bar">
            <button type="button" class="pf-page__back" aria-label="返回">${ICON.back}</button>
            <h2 id="${id}">订单详情</h2>
          </header>
          <div class="pf-page__body">
            <div class="pf-od__status">
              <b>${quick ? '待取餐' : '待使用'}</b>
              <p>${quick ? '到店出示取餐码即可取餐' : `有效期至 ${fmtDate(paid + 90 * 864e5)} · 随时退 · 过期自动退`}</p>
            </div>
            <div class="pf-card pf-od__voucher">
              ${d.image ? `<img src="${esc(d.image)}" alt="">` : '<span class="pf-od__ph"></span>'}
              <div><h3>${esc(d.item)}</h3><p>×${d.qty || 1}</p></div>
            </div>
            <div class="pf-card pf-voucher">
              ${quick ? `<div class="pf-pickup" aria-label="取餐码 ${esc(d.pickup)}">${esc(d.pickup)}</div>` : `<div class="pf-qr">${qrSvg(d.code)}</div>`}
              <p class="pf-code">${quick ? `取餐码：${esc(d.pickup)}` : `券码：${esc(d.code)}`}<button type="button" class="pf-copy" data-act="copy">复制</button></p>
            </div>
            <div class="pf-card pf-od__shop">
              <div><h3>${esc(d.shop)}</h3>${d.dist ? `<p>${esc(d.dist)}</p>` : ''}</div>
              <button type="button" class="pf-btn pf-btn--ghost" data-act="nav">导航</button>
            </div>
            <dl class="pf-card pf-od__info">
              ${row('订单编号', esc(d.orderNo || '—'))}
              ${row('下单时间', fmtTime(paid))}
              ${row('数量', `${d.qty || 1}`)}
              ${d.saved > 0 ? row('优惠', `<span class="pf-od__save">-¥${yuan(d.saved)}</span>`) : ''}
              ${row('实付', `<b>¥${yuan(d.price || 0)}</b>`)}
            </dl>
          </div>
          <div class="pf-mini-toast" aria-live="polite"></div>
        </section>`;
      this.querySelector('.pf-page__back').addEventListener('click', () => fire(this, 'detail-back', {}));
      this.addEventListener('keydown', (e) => { if (e.key === 'Escape') fire(this, 'detail-back', { via: 'escape' }); });
      this.querySelector('[data-act="nav"]').addEventListener('click', () => fire(this, 'detail-navigate', { shop: d.shop, dist: d.dist }));
      this.querySelector('[data-act="copy"]').addEventListener('click', () => {
        const text = (quick ? d.pickup : d.code).replace(/\s/g, '');
        navigator.clipboard?.writeText(text).catch(() => {});
        fire(this, 'pay-copy', { code: text });
        const t = this.querySelector('.pf-mini-toast');
        t.textContent = quick ? '取餐码已复制' : '券码已复制';
        t.classList.add('is-on'); clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.remove('is-on'), 1400);
      });
    }
    open() { requestAnimationFrame(() => { this.dataset.state = 'open'; this.querySelector('.pf-page').focus({ preventScroll: true }); }); }
    async close() { this.dataset.state = 'out'; await wait(reduce() ? 1 : 300); this.remove(); }
  }

  /* ───────── 步行引导（Demo：已在店附近，只剩最后一段步行） ───────── */
  class AmapWalkNav extends HTMLElement {
    set data(d) { this._d = d; }
    connectedCallback() { if (!this._built) this.build(); }
    build() {
      this._built = true;
      const d = this._d || {};
      const m = metres(d.dist);
      const min = Math.max(1, Math.ceil(m / 80));
      const id = `pf-wn-${Math.random().toString(36).slice(2, 7)}`;
      this.innerHTML = `
        <section class="pf-walk" role="dialog" aria-modal="true" aria-labelledby="${id}" tabindex="-1">
          <svg class="pf-walk__map" viewBox="0 0 402 874" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <rect width="402" height="874" fill="#eef0f3"/>
            <g fill="#e2e5ea"><rect x="24" y="210" width="130" height="180" rx="6"/><rect x="248" y="200" width="130" height="120" rx="6"/><rect x="248" y="350" width="130" height="200" rx="6"/><rect x="24" y="420" width="130" height="150" rx="6"/><rect x="24" y="600" width="130" height="140" rx="6"/><rect x="248" y="580" width="130" height="160" rx="6"/></g>
            <g fill="#fff"><rect x="172" y="0" width="58" height="874"/><rect x="0" y="752" width="402" height="40"/><rect x="0" y="330" width="172" height="22"/></g>
            <path class="pf-walk__route" d="M201 690 V420 H300" fill="none" stroke="var(--ds-color-route-start, #2f7bff)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1 14"/>
            <circle cx="201" cy="690" r="16" fill="rgba(47,123,255,0.18)"/><circle cx="201" cy="690" r="8" fill="#2f7bff" stroke="#fff" stroke-width="3"/>
            <g transform="translate(300 420)"><path d="M0 0c-9-12-15-19-15-27a15 15 0 0 1 30 0c0 8-6 15-15 27z" fill="var(--ds-color-route-end, #ff4d4f)"/><circle cy="-27" r="5.5" fill="#fff"/></g>
          </svg>
          <div class="pf-walk__guide">
            <span class="pf-walk__turn">${ICON.turn}</span>
            <div><b id="${id}">直行 ${Math.max(10, Math.round(m * 0.7 / 10) * 10)} 米后右转</b><p>前往 ${esc(d.shop)}</p></div>
          </div>
          <div class="pf-walk__bar">
            <div><b>${m} 米 · ${min} 分钟</b><p>步行 · 已在店附近</p></div>
            <button type="button" class="pf-btn pf-btn--ghost" data-act="exit">退出</button>
          </div>
        </section>`;
      this.querySelector('[data-act="exit"]').addEventListener('click', () => fire(this, 'walk-exit', {}));
      this.addEventListener('keydown', (e) => { if (e.key === 'Escape') fire(this, 'walk-exit', { via: 'escape' }); });
    }
    open() { requestAnimationFrame(() => { this.dataset.state = 'open'; this.querySelector('.pf-walk').focus({ preventScroll: true }); }); }
    async close() { this.dataset.state = 'out'; await wait(reduce() ? 1 : 260); this.remove(); }
  }

  const defs = { 'amap-pay-loading': AmapPayLoading, 'amap-pay-success': AmapPaySuccess, 'amap-order-bubble': AmapOrderBubble, 'amap-order-detail': AmapOrderDetail, 'amap-walk-nav': AmapWalkNav };
  for (const [tag, cls] of Object.entries(defs)) if (!customElements.get(tag)) customElements.define(tag, cls);
  window.PayFlow = { fromSheet, qrSvg };
})();
