// Renderer: тільки два бари. Все інше керується конфігом, який приходить з main.
/* global hexToRgba */ // визначений у lib/color.js, підключається як <script> перед цим файлом

const $ = (id) => document.getElementById(id);
const els = {
  frame:              $('frame'),
  leftBar:            $('leftBar'),
  rightBar:           $('rightBar'),
  leftFill:           $('leftFill'),
  rightFill:          $('rightFill'),
  driverCountWidget:  $('driverCountWidget'),
  dcCount:            $('dcCount'),
};

let cfg = null;     // приходить через onConfig

// hexToRgba визначений у lib/color.js, який підвантажується <script> до цього файлу.

function applyDriverCountPosition() {
  if (!cfg) return;
  const { driverCountLeft, driverCountTop, driverCountScale, driverCountColor } = cfg;
  const scale = driverCountScale || 1.0;
  els.driverCountWidget.style.transformOrigin = 'top left';
  els.driverCountWidget.style.transform = scale !== 1.0 ? `scale(${scale.toFixed(2)})` : '';
  // Колір: і іконка, і цифра через currentColor/inheritance
  els.driverCountWidget.style.color = driverCountColor || '#ff8c1a';
  // null = 8px від краю (CSS default). Не даємо віджету вийти за екран: так
  // працюють кнопки «право»/«низ» і старі координати після зміни роздільності.
  const place = (value, viewport, size) =>
    Math.max(0, Math.min(value ?? 8, viewport - size * scale - 8)) + 'px';
  const w = els.driverCountWidget;
  w.style.left = place(driverCountLeft, window.innerWidth, w.offsetWidth);
  w.style.top  = place(driverCountTop, window.innerHeight, w.offsetHeight);
}

function updateDriverCount(data) {
  if (!cfg || !cfg.showDriverCount || !data || data.connected === false) {
    els.driverCountWidget.classList.remove('visible');
    return;
  }
  // Не прив'язуємо до onTrack — лічильник актуальний навіть з гаражу
  const text = (data.driverCount && data.driverCount.total != null)
    ? String(data.driverCount.total)
    : '—';
  const wasVisible = els.driverCountWidget.classList.contains('visible');
  if (wasVisible && els.dcCount.textContent === text) return;
  els.dcCount.textContent = text;
  els.driverCountWidget.classList.add('visible');
  applyDriverCountPosition(); // ширина відома лише коли віджет видимий
}

function applyConfig(next) {
  cfg = next;
  const {
    color, opacity, barWidth, barHeight, barInset, borderRadius, borderColor, borderOpacity,
  } = cfg;

  document.documentElement.style.setProperty('--bar-color', color);
  document.documentElement.style.setProperty('--bar-opacity', String(opacity));

  const h = barHeight || 480;
  for (const bar of [els.leftBar, els.rightBar]) {
    bar.style.width = barWidth + 'px';
    bar.style.height = h + 'px';
    bar.style.top = `calc(50% - ${h / 2}px)`;
    bar.style.borderRadius = borderRadius + 'px';
    bar.style.borderColor = hexToRgba(borderColor || '#5a6a7a', borderOpacity);
  }
  els.leftBar.style.left = barInset + 'px';
  els.leftBar.style.right = '';
  els.rightBar.style.right = barInset + 'px';
  els.rightBar.style.left = '';
}

function setSide(side, hasIt, data) {
  const bar  = side === 'L' ? els.leftBar  : els.rightBar;
  const fill = side === 'L' ? els.leftFill : els.rightFill;

  // hideWhenClear=true (default): ховаємо bar коли нікого немає поруч.
  // hideWhenClear=false: тримаємо bar видимим з тонкою рамкою і 0% заливкою —
  // юзер бачить контури навіть без сусіда (для тюнінгу з desk без живої сесії).
  const hideWhenClear = !cfg || cfg.hideWhenClear !== false;
  const visible = !!hasIt || !hideWhenClear;
  bar.classList.toggle('visible', visible);

  if (!hasIt) {
    fill.classList.remove('active');
    // Прибираємо two-car до return — інакше анімація пульсу залишиться
    // на прихованому/очищеному барі і засвітиться при наступному появі.
    fill.classList.remove('two-car', 'unsure');
    fill.style.height = '0%';
    fill.style.top = '100%';
    return;
  }
  fill.classList.add('active');

  // Точка розширення для додаткових вторинних сигналів (twoLeft/twoRight, threeWide тощо):
  // додаємо клас на fill — CSS-анімація підхоплює решту.
  const twoSide = side === 'L' ? data.twoLeft : data.twoRight;
  fill.classList.toggle('two-car', !!twoSide && cfg?.twoCarPulse !== false);

  // Fill росте з тієї сторони, де ЗНАХОДИТЬСЯ сусід:
  //   phase > 0 (попереду) → top:0, fill стікає донизу — видно, що обганяє
  //   phase ≤ 0 (позаду / бортами) → fill анкорено внизу
  // Висота — overlap для САМЕ ЦІЄЇ сторони. Per-side overlap/phase
  // (overlapLeft+phaseLeft / overlapRight+phaseRight) розраховується у
  // lib/process.js через side-attribution state-машину; до того (legacy
  // пейлоади до v0.2.8) обидва бари ділили один data.overlap/phase і у
  // 3-wide заповнювалися однаково. Fallback на data.overlap/phase
  // підтримує цей старий шлях для mock'у та старих unit-test пейлоадів.
  const sideOverlap = side === 'L'
    ? (data.overlapLeft != null ? data.overlapLeft : data.overlap)
    : (data.overlapRight != null ? data.overlapRight : data.overlap);
  const sidePhase = side === 'L'
    ? (data.phaseLeft != null ? data.phaseLeft : data.phase)
    : (data.phaseRight != null ? data.phaseRight : data.phase);
  // 3-wide без історії: машини з обох боків є, але яка де — невідомо. Тоді весь
  // бар смугастий: «зайнято», без вигаданого перекриття.
  fill.classList.toggle('unsure', !!data.sidesUnknown);
  // Крок 0.2% ≈ 1 px на барі 480 px: заливка йде за даними без ривків і без transition.
  const overlapPct = data.sidesUnknown ? 100 : Math.round(sideOverlap * 500) / 5;
  const ahead = sidePhase > 0;
  const topPct = ahead ? 0 : (100 - overlapPct);

  fill.classList.toggle('ahead', ahead);
  fill.style.top = topPct + '%';
  fill.style.height = overlapPct + '%';
}

function update(data) {
  if (!data) return;
  $('notice').classList.toggle('visible', !!data.failed);

  if (data.connected === false) {
    setSide('L', false);
    setSide('R', false);
    updateDriverCount(null);
    return;
  }

  // Опція "ховати коли clear" — обидва бари 0%
  const hideAll = cfg && cfg.hideWhenClear && !data.hasLeft && !data.hasRight;
  setSide('L', !hideAll && data.hasLeft, data);
  setSide('R', !hideAll && data.hasRight, data);
  updateDriverCount(data);
}

window.overlay.onConfig((next) => {
  applyConfig(next);
  applyDriverCountPosition();
  if (!next.showDriverCount) els.driverCountWidget.classList.remove('visible');
});
window.overlay.onTelemetry(update);
window.addEventListener('resize', applyDriverCountPosition);

// initial state
update({ connected: false });
