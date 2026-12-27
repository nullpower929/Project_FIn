// ===== Хранилище (localStorage — в браузере, сервер не нужен) =====
const LS = {
  history: 'fin_history',
  plan: 'fin_plan',
  expenses: 'fin_expenses',
  incomes: 'fin_incomes',
  capital: 'fin_capital',
  rates: 'fin_rates',
  categories: 'fin_custom_categories',
  indicators: 'fin_custom_indicators',
  reminder: 'fin_reminder_dismissed',
};

// ===== Состояние облака (этап 8) — объявлено до первого save() =====
const cloudConfigured =
  typeof SUPABASE_URL === 'string' && SUPABASE_URL.trim() !== '' &&
  typeof SUPABASE_ANON_KEY === 'string' && SUPABASE_ANON_KEY.trim() !== '' &&
  typeof supabase !== 'undefined';

let cloudReady = false;   // можно ли отправлять изменения в облако
let cloudLoading = false; // идёт загрузка данных из облака
let syncTimer = null;     // таймер отложенной отправки
let sb = null;            // клиент Supabase
let enteredUserId = null; // пользователь, чьи данные уже загружены
let authMode = 'login';   // 'login' или 'register' на экране входа

function load(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
  scheduleCloudSync(); // этап 8: каждое сохранение уходит в облако (если включено)
}

function formatBYN(value) {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' Br';
}

// ===== Этап 11: валюты капитала =====
const CURRENCIES = {
  BYN: { symbol: 'Br', label: 'белорусский рубль' },
  USD: { symbol: '$', label: 'доллар США' },
  EUR: { symbol: '€', label: 'евро' },
};

function formatMoney(value, currency) {
  const num = Number(value) || 0;
  const sym = (CURRENCIES[currency] && CURRENCIES[currency].symbol) || currency;
  return num.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ' + sym;
}

// ===== Этап 12: курсы валют (подтягиваются при открытии) =====
// Источники: НБРБ (официальный курс РБ) → запасной er-api.com.
// Кэшируются в localStorage: без интернета работают сохранённые курсы.

const RATE_SOURCES = [
  {
    name: 'НБРБ',
    url: 'https://api.nbrb.by/exrates/rates?periodicity=0',
    parse: (data) => {
      const out = { BYN: 1 };
      for (const row of data) {
        const code = row.Cur_Abbreviation;
        if (code === 'USD' || code === 'EUR') {
          // Cur_Scale: сколько единиц валюты соответствует курсу (обычно 1)
          out[code] = row.Cur_OfficialRate / (row.Cur_Scale || 1);
        }
      }
      return out.BYN && out.USD && out.EUR ? out : null;
    },
  },
  {
    name: 'er-api',
    url: 'https://open.er-api.com/v6/latest/USD',
    parse: (data) => {
      if (!data || !data.rates || !data.rates.BYN) return null;
      // база USD: сколько BYN за 1 USD; EUR → BYN через USD
      return { BYN: 1, USD: data.rates.BYN, EUR: data.rates.BYN / data.rates.EUR };
    },
  },
];

function getRates() {
  return load(LS.rates, null); // { BYN:1, USD:3.0155, EUR:3.222, date:'2026-12-27', source:'НБРБ' }
}

// Сколько BYN в единице валюты (1 если курса нет или это BYN)
function rateFor(currency) {
  if (currency === 'BYN') return 1;
  const rates = getRates();
  if (!rates || !rates[currency]) return null; // нет курса — считаем не сможем
  return rates[currency];
}

// Перевод суммы в BYN. Возвращает null, если курс неизвестен.
function toBYN(amount, currency) {
  if (currency === 'BYN') return Number(amount) || 0;
  const r = rateFor(currency);
  if (r === null) return null;
  return (Number(amount) || 0) * r;
}

async function fetchRates() {
  const statusEl = document.getElementById('rate-status');
  if (statusEl) statusEl.textContent = 'Обновляю курсы…';

  for (const src of RATE_SOURCES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(src.url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const parsed = src.parse(await res.json());
      if (!parsed) continue;

      parsed.date = todayStr();
      parsed.source = src.name;
      localStorage.setItem(LS.rates, JSON.stringify(parsed));
      renderRateStatus();
      renderCapital(); // пересчитать всё в BYN по новому курсу
      return parsed;
    } catch {
      // пробуем следующий источник
    }
  }

  // ни один источник не ответил — оставляем кэш (или пусто)
  renderRateStatus();
  renderCapital();
  return null;
}

function renderRateStatus() {
  const el = document.getElementById('rate-status');
  if (!el) return;
  const rates = getRates();

  if (!rates || !rates.date) {
    el.textContent = '⚠ Курсы ещё не загружались — нужны для пересчёта USD/EUR в BYN.';
    el.className = 'status rate-warn';
    return;
  }

  const usd = rates.USD ? `1 $ = ${formatBYN(rates.USD)}` : '';
  const eur = rates.EUR ? `1 € = ${formatBYN(rates.EUR)}` : '';
  el.textContent = `Курсы от ${rates.date.split('-').reverse().join('.')} (${rates.source}) · ${[usd, eur].filter(Boolean).join(' · ')}`;
  el.className = 'status rate-ok';
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function currentMonthStr() {
  return todayStr().slice(0, 7);
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

// ===== Категории: готовые + свои (гиббрид, этап 4) =====
const CEILINGS = {
  housing: 0.35,
  joys: 0.05,
  mandatory: 0.5,
};

const GROUP_NAMES = {
  housing: 'Жильё',
  joys: 'Радости',
  mandatory: 'Обязательное',
};

const DEFAULT_CATEGORIES = [
  { name: '🏠 Жильё', group: 'housing' },
  { name: '🎉 Радости', group: 'joys' },
  { name: '🍞 Еда', group: 'mandatory' },
  { name: '🚌 Транспорт', group: 'mandatory' },
  { name: '💊 Здоровье', group: 'mandatory' },
  { name: '📱 Связь и подписки', group: 'mandatory' },
  { name: '📦 Прочее', group: 'mandatory' },
];

function getAllCategories() {
  return [...DEFAULT_CATEGORIES, ...load(LS.categories, [])];
}

// ===== Этап 10: доходы — готовые виды =====
const INCOME_TYPES = [
  '💰 Зарплата',
  '💼 Премия',
  '🔧 Подработка',
  '🎁 Подарок',
  '↩️ Возврат',
  '📦 Прочее',
];

// ===== Вкладки =====
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const name = btn.dataset.tab;
    document.getElementById('tab-plan').classList.toggle('hidden', name !== 'plan');
    document.getElementById('tab-fact').classList.toggle('hidden', name !== 'fact');
    document.getElementById('tab-charts').classList.toggle('hidden', name !== 'charts');
    if (name === 'fact') renderDiary();
    if (name === 'charts') renderCharts();
  });
});

// ===== Вкладка «План»: 6 формул (этап 3) =====

function calculate(salary, planExpenses) {
  return {
    capital: planExpenses * 300,   // 1. капитал для жизни на доходе (правило 4%)
    mandatory: salary * 0.5,       // 2. потолок обязательных трат (50%)
    housing: salary * 0.35,        // 3. жильё (до 35%)
    joys: salary * 0.05,           // 4. маленькие радости (до 5%)
    cushion: planExpenses * 3,     // 5. подушка безопасности (3 месяца)
    investments: salary * 0.2,     // 6. инвестиции (20% от ЗП)
  };
}

// Показать результаты плана (без сохранения — используется и при «Рассчитать»,
// и при восстановлении данных после входа в облако)
function renderPlanResults(salary, planExpenses, capital) {
  const r = calculate(salary, planExpenses);

  document.getElementById('r1').textContent = formatBYN(r.capital);
  document.getElementById('r2').textContent = formatBYN(r.mandatory);
  document.getElementById('r3').textContent = formatBYN(r.housing);
  document.getElementById('r4').textContent = formatBYN(r.joys);
  document.getElementById('r5').textContent = formatBYN(r.cushion);
  document.getElementById('r6').textContent = formatBYN(r.investments);

  // прогресс к цели (если введён текущий капитал)
  const progress = document.getElementById('progress');
  const capitalGoal = planExpenses * 300;

  if (!isNaN(capital) && capital >= 0 && capitalGoal > 0) {
    document.getElementById('p1').textContent = formatBYN((capital * 0.04) / 12);
    document.getElementById('p2').textContent =
      ((capital / capitalGoal) * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%';
    const left = capitalGoal - capital;
    document.getElementById('p3').textContent = left > 0 ? formatBYN(left) : 'Цель достигнута 🎉';
    progress.classList.remove('hidden');
  } else {
    progress.classList.add('hidden');
  }

  return r;
}

document.getElementById('calculate').addEventListener('click', () => {
  const salary = parseFloat(document.getElementById('salary').value);
  const planExpenses = parseFloat(document.getElementById('expenses').value);
  const results = document.getElementById('results');
  const status = document.getElementById('status');

  results.classList.remove('hidden');

  if (isNaN(salary) || isNaN(planExpenses) || salary < 0 || planExpenses < 0) {
    status.textContent = 'Введите числа в оба поля (ЗП и траты).';
    return;
  }

  const capital = getCapitalBYN();
  const r = renderPlanResults(salary, planExpenses, capital);

  // сохраняем план — он нужен дневнику для потолков
  save(LS.plan, { salary, expenses: planExpenses });
  status.textContent = 'План сохранён — можно вести дневник на вкладке «💸 Дневник трат».';
  saveHistory({ date: new Date().toISOString(), salary, expenses: planExpenses, ...r });
  renderHistory();
});

// ===== История расчётов (этап 3) =====

function getHistory() {
  return load(LS.history, []);
}

function saveHistory(entry) {
  const history = getHistory();
  history.unshift(entry);
  save(LS.history, history.slice(0, 50));
}

function renderHistory() {
  const history = getHistory();
  const section = document.getElementById('history');
  const list = document.getElementById('history-list');

  if (history.length === 0) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');
  list.innerHTML = '';

  for (const item of history) {
    const li = document.createElement('li');
    const date = new Date(item.date).toLocaleString('ru-RU');
    li.innerHTML =
      `<span class="history-date">${date}</span>` +
      `<span class="history-data">ЗП ${formatBYN(item.salary)} · траты ${formatBYN(item.expenses)}</span>` +
      `<span class="history-result">инвестиции ${formatBYN(item.investments)} · капитал ${formatBYN(item.capital)}</span>`;
    list.appendChild(li);
  }
}

document.getElementById('clear-history').addEventListener('click', () => {
  save(LS.history, []);
  renderHistory();
});

// ===== Свои показатели (этап 6) =====

function getIndicators() {
  return load(LS.indicators, []);
}

function renderCustomIndicators() {
  const list = document.getElementById('ind-list');
  const indicators = getIndicators();
  const salary = parseFloat(document.getElementById('salary').value);
  const planExpenses = parseFloat(document.getElementById('expenses').value);

  list.innerHTML = '';

  for (const ind of indicators) {
    const base = ind.base === 'salary' ? salary : planExpenses;
    const value = isNaN(base) ? null : base * ind.factor;

    const card = document.createElement('div');
    card.className = 'result custom-ind';

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent =
      `${ind.name} · ${ind.base === 'salary' ? 'ЗП' : 'траты'} × ${ind.factor.toLocaleString('ru-RU')}`;

    const val = document.createElement('span');
    val.className = 'value';
    val.textContent = value === null ? '—' : formatBYN(value);

    const del = document.createElement('button');
    del.className = 'ind-del';
    del.textContent = '✕';
    del.title = 'Удалить показатель';
    del.addEventListener('click', () => deleteIndicator(ind.id));

    card.appendChild(name);
    card.appendChild(val);
    card.appendChild(del);
    list.appendChild(card);
  }
}

function deleteIndicator(id) {
  save(LS.indicators, getIndicators().filter((i) => i.id !== id));
  document.getElementById('ind-status').textContent = 'Показатель удалён.';
  renderCustomIndicators();
}

document.getElementById('ind-add').addEventListener('click', () => {
  const nameInput = document.getElementById('ind-name');
  const factorInput = document.getElementById('ind-factor');
  const base = document.getElementById('ind-base').value;
  const name = nameInput.value.trim();
  const factor = parseFloat(factorInput.value);
  const status = document.getElementById('ind-status');

  if (!name) {
    status.textContent = 'Введите название показателя.';
    return;
  }
  if (isNaN(factor) || factor <= 0) {
    status.textContent = 'Введите множитель больше нуля (например, 0,3 или 300).';
    return;
  }

  const indicators = getIndicators();
  indicators.push({ id: Date.now() + Math.random(), name, base, factor });
  save(LS.indicators, indicators);

  nameInput.value = '';
  factorInput.value = '';
  status.textContent = `Показатель «${name}» добавлен.`;
  renderCustomIndicators();
});

document.getElementById('salary').addEventListener('input', renderCustomIndicators);
document.getElementById('expenses').addEventListener('input', renderCustomIndicators);

// ===== Напоминание в конце месяца (этап 6) =====

function prevMonthStr(m) {
  let [y, mo] = m.split('-').map(Number);
  mo -= 1;
  if (mo === 0) {
    mo = 12;
    y -= 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

function checkReminder(now = new Date()) {
  const banner = document.getElementById('reminder');
  const textEl = document.getElementById('reminder-text');
  const month = currentMonthStr();
  const day = now.getDate();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  const hasEntries = (m) => getExpenses().some((e) => e.date.startsWith(m));

  let text = null;

  if (day <= 7 && !hasEntries(prevMonthStr(month))) {
    // новый месяц, а за прошлый записей нет
    text = `Наступил новый месяц — внеси траты за ${monthLabel(prevMonthStr(month))}, пока не забыл(а).`;
  } else if (day >= daysInMonth - 4 && !hasEntries(month)) {
    // конец месяца, а записей за текущий нет
    text = `Скоро конец месяца — не забудь внести фактические траты за ${monthLabel(month)}!`;
  }

  if (!text || localStorage.getItem(LS.reminder) === month) {
    banner.classList.add('hidden');
    return;
  }

  textEl.textContent = text;
  banner.classList.remove('hidden');
}

document.getElementById('reminder-close').addEventListener('click', () => {
  localStorage.setItem(LS.reminder, currentMonthStr());
  document.getElementById('reminder').classList.add('hidden');
});

// ===== Дневник трат (этап 4) =====

function getExpenses() {
  return load(LS.expenses, []);
}

function renderCategorySelect() {
  const select = document.getElementById('exp-category');
  const current = select.value;
  select.innerHTML = '';

  for (const cat of getAllCategories()) {
    const opt = document.createElement('option');
    opt.value = cat.name;
    opt.textContent = cat.name;
    select.appendChild(opt);
  }

  const custom = document.createElement('option');
  custom.value = '__custom';
  custom.textContent = '➕ Своя категория...';
  select.appendChild(custom);

  if (current && current !== '__custom' && getAllCategories().some((c) => c.name === current)) {
    select.value = current;
  }
}

document.getElementById('exp-category').addEventListener('change', (e) => {
  document.getElementById('custom-category').classList.toggle('hidden', e.target.value !== '__custom');
});

document.getElementById('save-category').addEventListener('click', () => {
  const nameInput = document.getElementById('custom-name');
  const group = document.getElementById('custom-group').value;
  const name = nameInput.value.trim();
  const status = document.getElementById('diary-status');

  if (!name) {
    status.textContent = 'Введите название категории.';
    return;
  }

  const custom = load(LS.categories, []);
  if (getAllCategories().some((c) => c.name === name)) {
    status.textContent = `Категория «${name}» уже есть.`;
    return;
  }

  custom.push({ name, group });
  save(LS.categories, custom);
  nameInput.value = '';
  document.getElementById('custom-category').classList.add('hidden');
  renderCategorySelect();
  document.getElementById('exp-category').value = name;
  status.textContent = `Категория «${name}» добавлена в группу «${GROUP_NAMES[group]}».`;
});

document.getElementById('add-expense').addEventListener('click', () => {
  const amount = parseFloat(document.getElementById('exp-amount').value);
  const categoryName = document.getElementById('exp-category').value;
  const comment = document.getElementById('exp-comment').value.trim();
  const date = document.getElementById('exp-date').value || todayStr();
  const status = document.getElementById('diary-status');

  if (isNaN(amount) || amount <= 0) {
    status.textContent = 'Введите сумму траты.';
    return;
  }

  if (!categoryName || categoryName === '__custom') {
    status.textContent = 'Выберите категорию (или сначала сохраните свою).';
    return;
  }

  const category = getAllCategories().find((c) => c.name === categoryName);
  const list = getExpenses();
  list.push({
    id: Date.now() + Math.random(),
    date,
    amount,
    category: category.name,
    group: category.group,
    comment,
  });
  save(LS.expenses, list);

  document.getElementById('exp-amount').value = '';
  document.getElementById('exp-comment').value = '';
  document.getElementById('month-picker').value = date.slice(0, 7);
  status.textContent = `Добавлено: ${formatBYN(amount)} — ${category.name}`;
  renderDiary();
});

function deleteExpense(id) {
  save(LS.expenses, getExpenses().filter((e) => e.id !== id));
  renderDiary();
}

function renderDiary() {
  const plan = load(LS.plan, null);
  const noPlan = document.getElementById('no-plan');
  const diary = document.getElementById('diary');

  if (!plan) {
    noPlan.classList.remove('hidden');
    diary.classList.add('hidden');
    return;
  }

  noPlan.classList.add('hidden');
  diary.classList.remove('hidden');

  const month = document.getElementById('month-picker').value || currentMonthStr();
  const items = getExpenses().filter((e) => e.date.startsWith(month));

  // итоги по группам vs потолки
  const sums = { housing: 0, joys: 0, mandatory: 0 };
  for (const item of items) {
    sums[item.group] = (sums[item.group] || 0) + item.amount;
  }

  // Жильё и Радости — отдельно; Обязательное — включая жильё (правка: было 110% → стало 55%)
  const checks = [
    { id: 'sum-housing', fact: sums.housing, ceiling: plan.salary * CEILINGS.housing },
    { id: 'sum-joys', fact: sums.joys, ceiling: plan.salary * CEILINGS.joys },
    { id: 'sum-mandatory', fact: sums.housing + sums.mandatory, ceiling: plan.salary * CEILINGS.mandatory },
  ];

  for (const c of checks) {
    const diff = c.fact - c.ceiling;
    const card = document.getElementById(c.id);
    const detail = card.querySelector('.detail');

    card.querySelector('.value').textContent = formatBYN(c.fact);
    card.classList.remove('ok', 'over');

    if (diff > 0) {
      card.classList.add('over');
      detail.textContent = `потолок ${formatBYN(c.ceiling)} · перерасход ${formatBYN(diff)} 🔴`;
    } else {
      card.classList.add('ok');
      detail.textContent = `потолок ${formatBYN(c.ceiling)} · осталось ${formatBYN(-diff)} 🟢`;
    }
  }

  // Норма сбережений: (ЗП − фактические траты) ÷ ЗП, цель ≥ 20%
  const totalFact = sums.housing + sums.joys + sums.mandatory;
  const savingsCard = document.getElementById('sum-savings');
  const savingsValue = savingsCard.querySelector('.value');
  const savingsDetail = savingsCard.querySelector('.detail');
  savingsCard.classList.remove('ok', 'over');

  if (plan.salary > 0) {
    const rate = ((plan.salary - totalFact) / plan.salary) * 100;
    savingsValue.textContent = rate.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%';
    if (rate >= 20) {
      savingsCard.classList.add('ok');
      savingsDetail.textContent = 'норма ≥ 20% — в норме 🟢';
    } else {
      savingsCard.classList.add('over');
      savingsDetail.textContent = 'норма ≥ 20% — ниже нормы 🔴';
    }
  } else {
    savingsValue.textContent = '—';
    savingsDetail.textContent = 'укажите ЗП в плане';
  }

  // Прогноз до конца месяца (для текущего месяца)
  const forecastEl = document.getElementById('forecast');
  const now = new Date();

  if (month === currentMonthStr()) {
    const day = now.getDate();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const projected = day > 0 ? (totalFact / day) * daysInMonth : totalFact;
    forecastEl.textContent =
      `Факт ${formatBYN(totalFact)} из плана ${formatBYN(plan.expenses)} · прогноз к концу месяца ${formatBYN(projected)}`;
  } else {
    forecastEl.textContent = `Факт ${formatBYN(totalFact)} из плана ${formatBYN(plan.expenses)}`;
  }

  // Этап 10: доходы за месяц + общий баланс
  const incomeItems = getIncomes().filter((i) => i.date.startsWith(month));
  const totalIncome = incomeItems.reduce((sum, i) => sum + i.amount, 0);

  const incomeCard = document.getElementById('sum-income');
  incomeCard.querySelector('.value').textContent = formatBYN(totalIncome);
  incomeCard.querySelector('.detail').textContent =
    incomeItems.length > 0
      ? `записей: ${incomeItems.length} · нет потолка — это поступления`
      : 'пока нет записей';
  incomeCard.classList.toggle('ok', totalIncome > 0);
  incomeCard.classList.remove('over');

  renderIncomeList(incomeItems);
  renderBalance();

  renderExpenseList(items);
}

function renderExpenseList(items) {
  const ul = document.getElementById('expense-list');
  ul.innerHTML = '';

  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Записей за этот месяц пока нет.';
    ul.appendChild(li);
    return;
  }

  const sorted = [...items].sort((a, b) => b.date.localeCompare(a.date));

  for (const item of sorted) {
    const li = document.createElement('li');
    const day = `${item.date.slice(8, 10)}.${item.date.slice(5, 7)}`;

    const info = document.createElement('div');
    info.className = 'exp-info';

    const main = document.createElement('span');
    main.innerHTML =
      `<b>${day}</b> · ${escapeHtml(item.category)}` +
      (item.comment ? ` — ${escapeHtml(item.comment)}` : '');

    const amount = document.createElement('span');
    amount.className = 'exp-amount';
    amount.textContent = formatBYN(item.amount);

    info.appendChild(main);
    info.appendChild(amount);

    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '✕';
    del.title = 'Удалить запись';
    del.addEventListener('click', () => deleteExpense(item.id));

    li.appendChild(info);
    li.appendChild(del);
    ul.appendChild(li);
  }
}

document.getElementById('month-picker').addEventListener('change', renderDiary);

// ===== Этап 10: журнал доходов =====

function getIncomes() {
  return load(LS.incomes, []);
}

function renderIncomeTypeSelect() {
  const select = document.getElementById('inc-type');
  const current = select.value;
  select.innerHTML = '';

  for (const type of INCOME_TYPES) {
    const opt = document.createElement('option');
    opt.value = type;
    opt.textContent = type;
    select.appendChild(opt);
  }

  if (current && INCOME_TYPES.includes(current)) select.value = current;
}

document.getElementById('add-income').addEventListener('click', () => {
  const amount = parseFloat(document.getElementById('inc-amount').value);
  const type = document.getElementById('inc-type').value;
  const comment = document.getElementById('inc-comment').value.trim();
  const date = document.getElementById('inc-date').value || todayStr();
  const status = document.getElementById('income-status');

  if (isNaN(amount) || amount <= 0) {
    status.textContent = 'Введите сумму дохода.';
    return;
  }

  const list = getIncomes();
  list.push({
    id: Date.now() + Math.random(),
    date,
    amount,
    type,
    comment,
  });
  save(LS.incomes, list);

  document.getElementById('inc-amount').value = '';
  document.getElementById('inc-comment').value = '';
  document.getElementById('month-picker').value = date.slice(0, 7);
  status.textContent = `Добавлено: ${formatBYN(amount)} — ${type}`;
  renderDiary();
});

function deleteIncome(id) {
  save(LS.incomes, getIncomes().filter((i) => i.id !== id));
  renderDiary();
}

function renderIncomeList(items) {
  const ul = document.getElementById('income-list');
  ul.innerHTML = '';

  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Доходов за этот месяц пока нет.';
    ul.appendChild(li);
    return;
  }

  const sorted = [...items].sort((a, b) => b.date.localeCompare(a.date));

  for (const item of sorted) {
    const li = document.createElement('li');
    const day = `${item.date.slice(8, 10)}.${item.date.slice(5, 7)}`;

    const info = document.createElement('div');
    info.className = 'exp-info';

    const main = document.createElement('span');
    main.innerHTML =
      `<b>${day}</b> · ${escapeHtml(item.type)}` +
      (item.comment ? ` — ${escapeHtml(item.comment)}` : '');

    const amount = document.createElement('span');
    amount.className = 'exp-amount income-amount';
    amount.textContent = '+' + formatBYN(item.amount);

    info.appendChild(main);
    info.appendChild(amount);

    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '✕';
    del.title = 'Удалить запись';
    del.addEventListener('click', () => deleteIncome(item.id));

    li.appendChild(info);
    li.appendChild(del);
    ul.appendChild(li);
  }
}

// Общий баланс: весь капитал (в BYN по курсу) + все доходы − все траты
function renderBalance() {
  const capInfo = getCapitalBYNInfo();
  const capital = capInfo.sum;
  const totalIncome = getIncomes().reduce((sum, i) => sum + i.amount, 0);
  const totalExpense = getExpenses().reduce((sum, e) => sum + e.amount, 0);
  const balance = capital + totalIncome - totalExpense;

  const valueEl = document.getElementById('balance-value');
  const detailEl = document.getElementById('balance-detail');
  valueEl.textContent = formatBYN(balance);
  detailEl.textContent =
    `капитал ${formatBYN(capital)} + доходы ${formatBYN(totalIncome)} − траты ${formatBYN(totalExpense)}`;

  // отрицательный баланс — подсветим красным
  valueEl.classList.toggle('negative', balance < 0);

  // Этап 12: из чего складывается капитал (с пересчётом по курсу)
  const curEl = document.getElementById('balance-currencies');
  const totals = getCapitalTotals();
  const parts = Object.keys(totals)
    .filter((c) => totals[c] > 0)
    .map((c) => {
      if (c === 'BYN') return formatBYN(totals[c]);
      const conv = toBYN(totals[c], c);
      return conv === null
        ? `${formatMoney(totals[c], c)} (нет курса)`
        : `${formatMoney(totals[c], c)} → ${formatBYN(conv)}`;
    });

  if (parts.length > 0) {
    curEl.textContent = `капитал: ${parts.join(' · ')}`;
    curEl.classList.remove('hidden');
  } else {
    curEl.textContent = '';
    curEl.classList.add('hidden');
  }
}

// ===== Этап 11: журнал пополнений капитала =====

function getCapitalEntries() {
  return load(LS.capital, []);
}

// Суммы по валютам: { BYN: 100000, USD: 200, ... }
function getCapitalTotals() {
  const totals = {};
  for (const e of getCapitalEntries()) {
    const c = e.currency || 'BYN';
    totals[c] = (totals[c] || 0) + (Number(e.amount) || 0);
  }
  // всегда показываем BYN, даже если 0
  if (totals.BYN === undefined) totals.BYN = 0;
  return totals;
}

// Капитал в BYN — все валюты пересчитываются по курсу (этап 12).
// Возвращает { sum, missing: [...валюты без курса] }
function getCapitalBYNInfo() {
  const totals = getCapitalTotals();
  let sum = 0;
  const missing = [];
  for (const code of Object.keys(totals)) {
    const amount = totals[code];
    if (!amount) continue;
    const converted = toBYN(amount, code);
    if (converted === null) missing.push(code);
    else sum += converted;
  }
  return { sum, missing };
}

// Упрощённый доступ — только сумма в BYN
function getCapitalBYN() {
  return getCapitalBYNInfo().sum;
}

function renderCapitalTotals() {
  const box = document.getElementById('capital-totals');
  const totals = getCapitalTotals();
  box.innerHTML = '';

  const codes = ['BYN', 'USD', 'EUR'].filter((c) => totals[c] !== undefined && totals[c] > 0);
  if (codes.length === 0) {
    box.innerHTML = '<span class="capital-chip empty">Пока нет капитала — добавьте первое пополнение</span>';
    return;
  }

  for (const code of codes) {
    const chip = document.createElement('span');
    chip.className = 'capital-chip' + (code === 'BYN' ? ' main' : '');

    let html = `<span class="code">${code}</span><span class="sum">${formatMoney(totals[code], code)}</span>`;
    if (code !== 'BYN') {
      const conv = toBYN(totals[code], code);
      html += conv === null
        ? '<span class="conv">курс неизвестен</span>'
        : `<span class="conv">≈ ${formatBYN(conv)}</span>`;
    }
    chip.innerHTML = html;
    box.appendChild(chip);
  }

  // итог всего капитала в BYN
  const info = getCapitalBYNInfo();
  const total = document.createElement('span');
  total.className = 'capital-chip total';
  total.innerHTML = `<span class="code">ИТОГО</span><span class="sum">${formatBYN(info.sum)}</span>`;
  box.appendChild(total);

  if (info.missing.length > 0) {
    const warn = document.createElement('span');
    warn.className = 'capital-chip empty';
    warn.textContent = `нет курса: ${info.missing.join(', ')}`;
    box.appendChild(warn);
  }
}

function addCapital() {
  const amount = parseFloat(document.getElementById('cap-amount').value);
  const currency = document.getElementById('cap-currency').value;
  const date = document.getElementById('cap-date').value || todayStr();
  const comment = document.getElementById('cap-comment').value.trim();
  const status = document.getElementById('cap-status');

  if (isNaN(amount) || amount <= 0) {
    status.textContent = 'Введите сумму пополнения.';
    return;
  }

  const list = getCapitalEntries();
  list.push({
    id: Date.now() + Math.random(),
    date,
    amount,
    currency,
    comment,
  });
  save(LS.capital, list);

  document.getElementById('cap-amount').value = '';
  document.getElementById('cap-comment').value = '';
  status.textContent = `Добавлено: +${formatMoney(amount, currency)}`;
  renderCapital();
}

function deleteCapital(id) {
  save(LS.capital, getCapitalEntries().filter((e) => e.id !== id));
  document.getElementById('cap-status').textContent = 'Пополнение удалено.';
  renderCapital();
}

function renderCapitalList() {
  const ul = document.getElementById('capital-list');
  const entries = getCapitalEntries();
  ul.innerHTML = '';

  if (entries.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Пополнений пока нет.';
    ul.appendChild(li);
    return;
  }

  const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date));

  for (const item of sorted) {
    const li = document.createElement('li');
    const day = `${item.date.slice(8, 10)}.${item.date.slice(5, 7)}.${item.date.slice(0, 4)}`;

    const info = document.createElement('div');
    info.className = 'exp-info';

    const main = document.createElement('span');
    main.innerHTML =
      `<b>${day}</b> · <span class="cur-badge">${escapeHtml(item.currency || 'BYN')}</span>` +
      (item.comment ? ` — ${escapeHtml(item.comment)}` : '');

    const amount = document.createElement('span');
    amount.className = 'exp-amount income-amount';
    amount.textContent = '+' + formatMoney(item.amount, item.currency || 'BYN');

    info.appendChild(main);
    info.appendChild(amount);

    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '✕';
    del.title = 'Удалить пополнение';
    del.addEventListener('click', () => deleteCapital(item.id));

    li.appendChild(info);
    li.appendChild(del);
    ul.appendChild(li);
  }
}

// Полная перерисовка блока капитала + всего, что от него зависит
function renderCapital() {
  renderCapitalTotals();
  renderCapitalList();
  renderBalance();

  // прогресс к цели зависит от BYN-капитала
  const plan = load(LS.plan, null);
  if (plan) renderPlanResults(plan.salary, plan.expenses, getCapitalBYN());
}

document.getElementById('cap-add').addEventListener('click', addCapital);

// ===== Графики (этап 5, Chart.js; этап 9 — цвета из дизайн-токенов) =====
const MONTH_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

// цвет из CSS-переменной текущей темы (светлой или тёмной)
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function chartTooltipStyle() {
  return {
    backgroundColor: cssVar('--card-bg'),
    titleColor: cssVar('--text'),
    bodyColor: cssVar('--text'),
    borderColor: cssVar('--border'),
    borderWidth: 1,
    padding: 10,
    cornerRadius: 8,
    displayColors: true,
  };
}

function monthLabel(m) {
  const [y, mo] = m.split('-');
  return `${MONTH_SHORT[Number(mo) - 1]} ${y.slice(2)}`;
}

function getMonthlyStats() {
  const byMonth = {};
  for (const e of getExpenses()) {
    const m = e.date.slice(0, 7);
    if (!byMonth[m]) byMonth[m] = { housing: 0, joys: 0, mandatory: 0 };
    byMonth[m][e.group] = (byMonth[m][e.group] || 0) + e.amount;
  }
  return Object.keys(byMonth).sort().map((m) => ({ month: m, ...byMonth[m] }));
}

let monthsChart = null;
let structureChart = null;

function renderCharts() {
  const stats = getMonthlyStats();
  const empty = document.getElementById('charts-empty');
  const content = document.getElementById('charts-content');

  if (monthsChart) { monthsChart.destroy(); monthsChart = null; }
  if (structureChart) { structureChart.destroy(); structureChart = null; }

  if (stats.length === 0) {
    empty.classList.remove('hidden');
    content.classList.add('hidden');
    return;
  }

  empty.classList.add('hidden');
  content.classList.remove('hidden');

  const plan = load(LS.plan, null);
  const planTotal = plan && plan.expenses > 0 ? plan.expenses : null; // линия плановых трат

  // 1. Траты по месяцам: столбики по группам + линия суммы потолков
  const datasets = [
    { type: 'bar', label: '🏠 Жильё', data: stats.map((s) => s.housing), backgroundColor: cssVar('--housing'), stack: 'a' },
    { type: 'bar', label: '🎉 Радости', data: stats.map((s) => s.joys), backgroundColor: cssVar('--joys'), stack: 'a' },
    { type: 'bar', label: '🧾 Обязательное', data: stats.map((s) => s.mandatory), backgroundColor: cssVar('--mandatory'), stack: 'a' },
  ];

  if (planTotal !== null) {
    datasets.push({
      type: 'line',
      label: 'План на месяц',
      data: stats.map(() => planTotal),
      borderColor: cssVar('--danger'),
      borderDash: [6, 4],
      borderWidth: 2,
      pointRadius: 0,
      stack: 'ceiling',
    });
  }

  monthsChart = new Chart(document.getElementById('chart-months'), {
    data: {
      labels: stats.map((s) => monthLabel(s.month)),
      datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          stacked: true,
          ticks: { color: cssVar('--chart-text') },
          grid: { color: cssVar('--chart-grid') },
        },
        y: {
          stacked: true,
          ticks: { color: cssVar('--chart-text'), callback: (v) => v.toLocaleString('ru-RU') + ' Br' },
          grid: { color: cssVar('--chart-grid') },
        },
      },
      plugins: {
        tooltip: {
          ...chartTooltipStyle(),
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${(ctx.parsed.y ?? ctx.parsed).toLocaleString('ru-RU')} Br`,
          },
        },
      },
    },
  });

  // 2. Кольцо: структура последнего месяца с записями
  const last = stats[stats.length - 1];
  document.getElementById('chart-month-label').textContent = `Месяц: ${monthLabel(last.month)}`;

  structureChart = new Chart(document.getElementById('chart-structure'), {
    type: 'doughnut',
    data: {
      labels: ['🏠 Жильё', '🎉 Радости', '🧾 Обязательное'],
      datasets: [{
        data: [last.housing, last.joys, last.mandatory],
        backgroundColor: [cssVar('--housing'), cssVar('--joys'), cssVar('--mandatory')],
        borderColor: cssVar('--card-bg'),
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
          ...chartTooltipStyle(),
          callbacks: {
            label: (ctx) => `${ctx.label}: ${ctx.parsed.toLocaleString('ru-RU')} Br`,
          },
        },
      },
    },
  });
}

// ===== Пресеты: готовые показатели при первом открытии (этап 7) =====
const PRESET_INDICATORS = [
  { name: 'Консервативный капитал (3,5%)', base: 'expenses', factor: 343 },
  { name: 'Подушка на 6 месяцев', base: 'expenses', factor: 6 },
  { name: 'Годовые сбережения (20% ЗП)', base: 'salary', factor: 2.4 },
  { name: 'Фонд «месяц без ЗП»', base: 'expenses', factor: 1 },
  { name: 'ЗП до вычетов (при ставке 13%)', base: 'salary', factor: 1.149 },
];

if (localStorage.getItem(LS.indicators) === null) {
  save(LS.indicators, PRESET_INDICATORS.map((p, i) => ({ id: `preset-${i}`, ...p })));
}

// ===== Инициализация =====
document.getElementById('month-picker').value = currentMonthStr();
document.getElementById('exp-date').value = todayStr();
document.getElementById('inc-date').value = todayStr();
document.getElementById('cap-date').value = todayStr();
renderCategorySelect();
renderIncomeTypeSelect();
renderHistory();
renderDiary();
renderCapital();
renderCustomIndicators();
checkReminder();

// Этап 12: курсы валют подтягиваются при каждом открытии
renderRateStatus();
fetchRates();

// ===== Этап 8: вход, облако (Supabase), резервная копия =====

const SYNCED_KEYS = [LS.plan, LS.expenses, LS.incomes, LS.capital, LS.history, LS.categories, LS.indicators];

// --- данные: сборка/применение пакета ---

function collectData() {
  const out = {};
  for (const key of SYNCED_KEYS) out[key] = load(key, null);
  return out;
}

function applyData(data) {
  if (!data || typeof data !== 'object') return;
  for (const key of SYNCED_KEYS) {
    if (key in data) localStorage.setItem(key, JSON.stringify(data[key]));
  }
}

// --- статус синхронизации ---

function setSyncStatus(text, cls) {
  const el = document.getElementById('sync-status');
  el.textContent = text;
  el.className = 'sync-status' + (cls ? ' ' + cls : '');
}

// --- автосохранение: каждое изменение уходит в облако (с задержкой) ---

function scheduleCloudSync() {
  if (!cloudReady || cloudLoading) return;
  localStorage.setItem('fin_dirty', '1');
  setSyncStatus('⏳ сохранение…');
  clearTimeout(syncTimer);
  syncTimer = setTimeout(pushCloud, 800);
}

async function pushCloud() {
  if (!sb || !cloudReady) return;
  try {
    const { data: authData } = await sb.auth.getUser();
    if (!authData.user) return;
    const { error } = await sb.from('fin_data').upsert({
      user_id: authData.user.id,
      data: collectData(),
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    localStorage.removeItem('fin_dirty');
    setSyncStatus('☁ синхронизировано', 'ok');
  } catch {
    setSyncStatus('⚠ нет связи — данные сохранены в браузере', 'warn');
  }
}

// --- полная перерисовка после загрузки данных из облака ---

function renderAll() {
  const plan = load(LS.plan, null);
  if (plan) {
    document.getElementById('salary').value = plan.salary;
    document.getElementById('expenses').value = plan.expenses;
    document.getElementById('results').classList.remove('hidden');
    renderPlanResults(plan.salary, plan.expenses, getCapitalBYN());
  }
  renderCategorySelect();
  renderHistory();
  renderDiary();
  renderCapital();
  renderCustomIndicators();
  checkReminder();
  const active = document.querySelector('.tab.active');
  if (active && active.dataset.tab === 'charts') renderCharts();
}

// --- вход: подтягиваем данные пользователя из облака ---

async function enterApp(user) {
  enteredUserId = user.id;
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('account').classList.remove('hidden');
  document.getElementById('account-email').textContent = user.email;

  cloudLoading = true;
  let needPush = localStorage.getItem('fin_dirty') === '1'; // были правки без связи — отправляем их

  if (!needPush) {
    try {
      const { data, error } = await sb.from('fin_data')
        .select('data').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      if (data && data.data && Object.keys(data.data).length > 0) {
        applyData(data.data);   // облако главнее — восстанавливаем экран
        renderAll();
      } else {
        needPush = true;        // в облаке пусто — отправляем данные с этого устройства
      }
    } catch {
      needPush = true;          // нет связи — попробуем отправить то, что есть
    }
  }

  cloudLoading = false;
  cloudReady = true;

  if (needPush) {
    scheduleCloudSync();
  } else {
    setSyncStatus('☁ синхронизировано', 'ok');
  }
}

// --- экран входа ---

function showAuth() {
  document.getElementById('account').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
  setAuthMessage('', '');
}

function setAuthMessage(text, kind) {
  const el = document.getElementById('auth-error');
  el.textContent = text;
  el.className = 'status' + (kind ? ' ' + kind : '');
}

function authErrorText(err) {
  const msg = (err && err.message) || '';
  if (msg.includes('Invalid login credentials')) return 'Неверный email или пароль.';
  if (msg.includes('already registered')) return 'Такой email уже зарегистрирован — переключитесь на «Вход».';
  if (msg.includes('at least 6') || msg.includes('Password should')) return 'Пароль должен быть не короче 6 символов.';
  if (msg.includes('Email not confirmed')) return 'Подтвердите email по ссылке из письма.';
  if (msg.includes('valid email') || msg.includes('invalid format')) return 'Проверьте формат email.';
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('FetchError')) {
    return 'Нет интернета — проверьте соединение.';
  }
  return msg ? `Ошибка: ${msg}` : 'Неизвестная ошибка, попробуйте ещё раз.';
}

function setAuthMode(mode) {
  authMode = mode;
  document.getElementById('auth-tab-login').classList.toggle('active', mode === 'login');
  document.getElementById('auth-tab-register').classList.toggle('active', mode === 'register');
  document.getElementById('auth-submit').textContent = mode === 'login' ? 'Войти' : 'Зарегистрироваться';
  document.getElementById('auth-forgot').classList.toggle('hidden', mode !== 'login');
  document.getElementById('auth-password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  setAuthMessage('', '');
}

async function authSubmit() {
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const btn = document.getElementById('auth-submit');

  if (!email || !password) {
    setAuthMessage('Введите email и пароль.', 'err');
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Подождите…';

  try {
    if (authMode === 'register') {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) throw error;
      document.getElementById('auth-password').value = '';
      if (data.session) {
        // подтверждение email выключено — вошли сразу, дальше всё сделает handleSession
      } else {
        setAuthMessage('Аккаунт создан! Подтвердите email по ссылке из письма и войдите.', 'ok');
        setAuthMode('login');
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      document.getElementById('auth-password').value = '';
      // успешный вход обработает handleSession (onAuthStateChange)
    }
  } catch (e) {
    setAuthMessage(authErrorText(e), 'err');
  }

  btn.disabled = false;
  btn.textContent = authMode === 'login' ? 'Войти' : 'Зарегистрироваться';
}

// --- реакция на смену сессии (вход, выход, загрузка страницы) ---

function handleSession(event, session) {
  if (!session) {
    enteredUserId = null;
    cloudReady = false;
    clearTimeout(syncTimer);
    if (event === 'SIGNED_OUT') clearLocalData(); // выход = данные не остаются на устройстве
    showAuth();
    return;
  }
  if (session.user.id === enteredUserId) return; // уже вошли — не грузим повторно
  enterApp(session.user);
}

function clearLocalData() {
  for (const key of SYNCED_KEYS) localStorage.removeItem(key);
  localStorage.removeItem('fin_dirty');
}

// --- кнопки экрана входа ---

document.getElementById('auth-tab-login').addEventListener('click', () => setAuthMode('login'));
document.getElementById('auth-tab-register').addEventListener('click', () => setAuthMode('register'));
document.getElementById('auth-submit').addEventListener('click', authSubmit);

document.getElementById('auth-forgot').addEventListener('click', async () => {
  const email = document.getElementById('auth-email').value.trim();
  if (!email) {
    setAuthMessage('Сначала введите email.', 'err');
    return;
  }
  try {
    const { error } = await sb.auth.resetPasswordForEmail(email);
    if (error) throw error;
    setAuthMessage(`Письмо со ссылкой для смены пароля отправлено на ${email}.`, 'ok');
  } catch (e) {
    setAuthMessage(authErrorText(e), 'err');
  }
});

// --- выход: сначала дожидаемся сохранения, потом чистим данные устройства ---

document.getElementById('logout').addEventListener('click', async () => {
  const btn = document.getElementById('logout');
  if (localStorage.getItem('fin_dirty') === '1') {
    btn.disabled = true;
    btn.textContent = 'Сохранение…';
    await pushCloud();
    btn.disabled = false;
    btn.textContent = 'Выйти';
    if (localStorage.getItem('fin_dirty') === '1' &&
        !confirm('Не удалось сохранить изменения в облако (нет связи?). Всё равно выйти? Данные на этом устройстве удалятся.')) {
      return;
    }
  }
  await sb.auth.signOut();
});

// --- резервная копия: экспорт и импорт файла ---

function exportData() {
  const payload = {
    app: 'Project_Fin',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: collectData(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `project-fin-${todayStr()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  document.getElementById('data-status').textContent =
    `Файл project-fin-${todayStr()}.json скачан — сохраните его в надёжном месте.`;
}

function importData(file) {
  const status = document.getElementById('data-status');
  const reader = new FileReader();

  reader.onload = () => {
    let payload;
    try {
      payload = JSON.parse(reader.result);
    } catch {
      status.textContent = 'Файл не похож на нашу выгрузку (это не JSON).';
      return;
    }

    const data = payload && payload.data;
    if (!data || typeof data !== 'object' || !(LS.plan in data || LS.expenses in data)) {
      status.textContent = 'В файле нет данных Project_Fin — выберите другой файл.';
      return;
    }

    if (!confirm('Заменить текущие данные данными из файла? Текущие данные будут потеряны.')) {
      status.textContent = 'Импорт отменён.';
      return;
    }

    applyData(data);
    renderAll();
    if (cloudReady) scheduleCloudSync();
    status.textContent = 'Данные из файла загружены и сохранены.';
  };

  reader.readAsText(file);
}

document.getElementById('export-btn').addEventListener('click', exportData);
document.getElementById('import-btn').addEventListener('click', () => {
  document.getElementById('import-file').click();
});
document.getElementById('import-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) importData(file);
});

// --- запуск: если ключи Supabase вставлены — включаем вход и облако ---

if (cloudConfigured) {
  sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  sb.auth.onAuthStateChange(handleSession);
  sb.auth.getSession().then(({ data }) => {
    handleSession('INITIAL_SESSION', data.session);
  });
}

// ===== Этап 9: светлая/тёмная тема =====

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme, remember) {
  document.documentElement.setAttribute('data-theme', theme);

  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b1220' : '#eef2ff');

  if (remember) localStorage.setItem('fin_theme', theme);

  // графики перерисовываем в цветах новой темы
  const active = document.querySelector('.tab.active');
  if (active && active.dataset.tab === 'charts') renderCharts();
}

// тема уже применена скриптом в <head> — просто ставим иконку и подхватываем мету
applyTheme(currentTheme(), false);

document.getElementById('theme-toggle').addEventListener('click', () => {
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
});
