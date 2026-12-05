/* 到达页意图模拟器 · 交互 */
(() => {
  const I = window.ArrivalIntent;
  const R = window.ArrivalRender;
  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // 地址栏 ?scene=explore 可直接打开某个样例
  const initial = new URLSearchParams(location.search).get('scene');
  const s = { scene: I.SCENE[initial] ? initial : 'shop' };
  Object.assign(s, I.SCENE[s.scene].preset);

  const DIM_ORDER = ['move', 'grid', 'city', 'dest', 'poi', 'time', 'fav'];
  // 终点类型：s.scene = 所在片区（商场 / 景区 / 写字楼），s.abs = area | point（餐饮单店，沿用当前片区）
  const destOf = () => (s.abs === 'point' ? 'point' : s.scene);
  // 样例只是一组预设：所有维度都与某个样例一致时它才高亮
  const SAMPLE_KEYS = ['move', 'grid', 'city', 'abs', 'time', 'fav', 'poi'];
  const sampleOn = (k) => s.scene === k && SAMPLE_KEYS.every((d) => I.SCENE[k].preset[d] === s[d]);

  function renderPanel() {
    $('scenes').innerHTML = Object.entries(I.SCENE).map(([k, v]) => `
      <button type="button" class="scene" data-scene="${k}" aria-pressed="${sampleOn(k)}">
        <b>${esc(v.n)}</b><span>${esc(v.short)}</span>
      </button>`).join('');

    $('dims').innerHTML = DIM_ORDER.map((key) => {
      const d = I.DIM[key];
      const off = key === 'poi' && s.abs !== 'point';
      const cur = key === 'dest' ? destOf() : s[key];
      return `<div class="dim"${off ? ' data-disabled' : ''}>
        <div class="dim__head">${(window.DIM_ICONS || {})[key] || ''}<span class="dim__label">${esc(d.label)}</span></div>
        <div class="chips" role="group" aria-label="${esc(d.label)}">${Object.entries(d.opts).map(([v, n]) => {
          const dis = off;
          return `<button type="button" class="chip" data-k="${key}" data-v="${v}" aria-pressed="${cur === v && !dis}"${dis ? ' disabled' : ''}>${esc(n)}</button>`;
        }).join('')}</div></div>`;
    }).join('');

    const L = I.layout(s);
    $('order').innerHTML = L.map((k, i) => `
      <li><button type="button" class="order__item" data-goto="${k}">
        <span class="order__no">${i + 1}</span><span class="order__name">${esc(I.titleOf(k, s))}</span><span class="order__desc">${esc(I.describe(k, s))}</span>
      </button></li>`).join('');
  }

  function renderPhone(resetScroll) {
    const page = $('page');
    page.className = `page${s.move === 'taxi' ? ' is-taxi' : ''}`;
    page.innerHTML = R.page(s);
    $('screen').querySelectorAll('amap-order-sheet, amap-pay-loading, amap-pay-success, amap-order-bubble, amap-order-detail, amap-walk-nav').forEach((x) => x.remove());   // 换场景时收起浮层和订单入口
    paying = false;
    $('clock').textContent = I.CLOCK[s.time];
    $('statusbar').className = 'statusbar is-regular';   // 三个场景 Figma 顶部都有 4 的内边距
    if (resetScroll) $('scroll').scrollTop = 0;
  }

  function render(resetScroll = false) {
    renderPanel();
    renderPhone(resetScroll);
  }

  document.addEventListener('click', (e) => {
    const scene = e.target.closest('[data-scene]');
    if (scene) {
      s.scene = scene.dataset.scene;
      Object.assign(s, I.SCENE[s.scene].preset);
      history.replaceState(null, '', `?scene=${s.scene}`);
      render(true);
      return;
    }
    const chip = e.target.closest('button[data-k]');
    if (chip && !chip.disabled) {
      const { k, v } = chip.dataset;
      if (k === 'dest') {
        if (v === 'point') s.abs = 'point';
        else { s.scene = v; s.abs = 'area'; }
      } else s[k] = v;
      render(k === 'dest');
      return;
    }
    const go = e.target.closest('[data-goto]');
    if (go) {
      const el = $('page').querySelector(`[data-mod="${go.dataset.goto}"]`) || $('page').querySelector('.pg-top');
      if (!el) return;
      const scroll = $('scroll');
      scroll.scrollTo({ top: el.offsetTop - 51 - 8, behavior: 'smooth' });
      el.removeAttribute('data-flash'); void el.offsetWidth; el.setAttribute('data-flash', '');
    }
  });

  // 手机里组件派发的事件 → 左侧日志
  const EVENTS = ['nav-back', 'nav-search', 'nav-share', 'nav-more', 'trip-replay', 'facility-select', 'bill-pay', 'bill-fee', 'bill-more', 'bill-action',
    'card-primary', 'card-secondary', 'card-review', 'card-deal', 'card-more', 'card-order-buy', 'card-order-swap', 'poi-more', 'poi-select', 'poi-favorite',
    'more-select', 'dish-select', 'nearby-select', 'recommend-select', 'recommend-favorite', 'place-select', 'place-action', 'transit-select',
    'section-more', 'service-action'];
  EVENTS.forEach((type) => $('page').addEventListener(type, (e) => {
    const d = e.detail && Object.keys(e.detail).length ? JSON.stringify(e.detail, (k, v) => (k === 'item' || k === 'deal' ? undefined : v)) : '';
    $('log').innerHTML = `最近交互：<b>${esc(type)}</b> ${esc(d)}`;
  }));

  // CTA → 下单浮层（Figma 1057:4138）：内容按点开的那张卡生成（app/orders.js）
  // 看团购 / 看优惠 / 订门票 → 卡片上的优惠或门票；点卡片上的某条优惠 → 打开时选中它；一键下单 → 该店推荐商品
  const assetBase = () => document.querySelector('[asset-base]')?.getAttribute('asset-base') ?? '../assets/';
  let openedCard = null;   // 用户点开的那张卡：付款成功页、悬浮入口都按它生成
  let paying = false;
  function openOrder(e, opts = {}) {
    const el = e.target.closest('amap-place-card, amap-restaurant-card');
    const card = el && R.card(el.dataset.card);
    if (!card) return;
    openedCard = card;
    const screen = $('screen');
    screen.querySelectorAll('amap-order-sheet').forEach((x) => x.remove());
    screen.insertAdjacentHTML('beforeend', window.ArrivalOrders.forCard(card, s, assetBase(), opts));
    const sheet = screen.querySelector('amap-order-sheet');
    window.ArrivalOrders.bind(sheet);
    requestAnimationFrame(() => sheet.open());
  }
  $('page').addEventListener('card-primary', (e) => openOrder(e));
  $('page').addEventListener('card-order-buy', (e) => openOrder(e));
  $('page').addEventListener('card-deal', (e) => {
    const card = R.card(e.target.closest('amap-place-card')?.dataset.card);
    if (card) openOrder(e, { deal: e.detail.index });   // 一键下单的店：已选商品换成这条团购
  });
  // 付款流程（Figma「下单链路 · 支付状态」/ 作品集 P16b）：
  // 去下单 → 正在创建订单 ≈1s → 支付中 2s（加载圈 2 圈）→ 购买成功浮层上滑 → × → 缩成右侧悬浮入口
  // 查看导航 → 步行引导，退出后落到同一个悬浮入口；查看订单 → 订单详情，返回回到原处
  // 悬浮入口小卡片：查看券码 → 券码浮层（× 缩回入口）；查看订单 → 订单详情
  $('screen').addEventListener('order-submit', async (e) => {
    const sheet = e.target.closest('amap-order-sheet');
    if (!sheet || paying) return;
    paying = true;
    const screen = $('screen');
    const data = window.PayFlow.fromSheet(sheet, openedCard || {}, assetBase());
    const btn = sheet.querySelector('.os-footer__action');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }

    const loading = document.createElement('amap-pay-loading');
    screen.appendChild(loading);
    await loading.run(data.free
      ? [{ text: '正在领取…', ms: 1000 }]
      : [{ text: '正在创建订单…', ms: 1000 }, { text: '支付中 请稍候…', ms: 2000 }]);
    if (!loading.isConnected) return;   // 加载途中换了场景

    sheet.remove();
    screen.querySelectorAll('amap-order-bubble').forEach((b) => b.remove());   // 只保留最近一笔
    const success = document.createElement('amap-pay-success');
    success.data = data;
    screen.appendChild(success);
    success.show();
    loading.done();
    paying = false;

    wireSuccess(success, data);
  });

  // 成功 / 券码浮层：× 缩成悬浮入口；查看导航 → 步行引导；查看订单 → 订单详情
  function wireSuccess(success, data, bubble = null) {
    const screen = $('screen');
    success.addEventListener('pay-close', async () => {
      if (success.dataset.state === 'collapsing') return;
      const b = bubble || makeBubble(data);
      b.style.visibility = 'hidden';
      await success.collapseTo(b.anchor());
      success.remove();
      b.style.visibility = '';
      b.enter();
    }, { once: true });
    success.addEventListener('pay-navigate', () => {
      openWalk(data, () => {   // 退出导航：订单仍待使用，落到和 × 一样的悬浮入口
        const b = bubble || makeBubble(data);
        b.style.visibility = '';
        b.enter();
      });
      setTimeout(() => success.remove(), 280);   // 导航页盖住后再撤掉浮层
    });
    success.addEventListener('pay-view-order', () => openDetail(data));
    if (!screen.contains(success)) screen.appendChild(success);
  }
  function makeBubble(data) {
    const screen = $('screen');
    screen.querySelectorAll('amap-order-bubble').forEach((b) => b.remove());
    const bubble = document.createElement('amap-order-bubble');
    bubble.data = data;
    bubble.style.visibility = 'hidden';
    screen.appendChild(bubble);
    return bubble;
  }
  // 全屏 Demo 页盖住了页面里的状态栏，复制一份放进去
  function withStatusbar(el) {
    const sb = $('statusbar').cloneNode(true);
    sb.removeAttribute('id');
    sb.querySelector('#clock')?.removeAttribute('id');
    el.firstElementChild?.prepend(sb);
  }
  function openDetail(data) {
    const detail = document.createElement('amap-order-detail');
    detail.data = data;
    $('screen').appendChild(detail);
    withStatusbar(detail);
    detail.open();
    detail.addEventListener('detail-back', () => detail.close(), { once: true });
    detail.addEventListener('detail-navigate', () => openWalk(data));
  }
  function openWalk(data, onExit) {
    const walk = document.createElement('amap-walk-nav');
    walk.data = data;
    $('screen').appendChild(walk);
    withStatusbar(walk);
    walk.open();
    walk.addEventListener('walk-exit', () => { walk.close(); onExit?.(); }, { once: true });
  }
  // 悬浮入口小卡片
  $('screen').addEventListener('bubble-voucher', (e) => {
    const bubble = e.target.closest('amap-order-bubble');
    if (!bubble) return;
    const success = document.createElement('amap-pay-success');
    success.setAttribute('mode', 'voucher');
    success.data = bubble._d;
    bubble.style.visibility = 'hidden';
    wireSuccess(success, bubble._d, bubble);
    success.show();
  });
  $('screen').addEventListener('bubble-view-order', (e) => {
    const bubble = e.target.closest('amap-order-bubble');
    if (bubble) openDetail(bubble._d);
  });

  ['option-select', 'quantity-change', 'addon-change', 'order-submit', 'sheet-close',
    'pay-navigate', 'pay-view-order', 'pay-reserve', 'pay-copy', 'bubble-open', 'bubble-voucher', 'bubble-view-order', 'detail-back', 'detail-navigate', 'walk-exit'].forEach((type) => $('screen').addEventListener(type, (e) => {
    if (e.target.closest('#page')) return;
    const d = e.detail ? JSON.stringify(e.detail, (k, v) => (k === 'item' ? undefined : v)) : '';
    $('log').innerHTML = `最近交互：<b>${esc(type)}</b> ${esc(d)}`;
  }));

  // 视口不够高时整体缩小手机
  function fit() {
    const frame = $('frame');
    const need = 874 + 22 + 40;
    const k = window.innerWidth <= 960 ? Math.min(1, (window.innerWidth - 32) / 424) : Math.min(1, (window.innerHeight - 56) / need);
    frame.style.transform = k < 1 ? `scale(${k.toFixed(3)})` : '';
    frame.style.marginBottom = k < 1 ? `${-(1 - k) * (874 + 22)}px` : '';
  }
  window.addEventListener('resize', fit);

  render(true);
  fit();
})();
