// ===== Хранилище (localStorage — в браузере, сервер не нужен) =====
const LS = {
  history: 'fin_history',
  plan: 'fin_plan',
  expenses: 'fin_expenses',
  categories: 'fin_custom_categories',
  indicators: 'fin_custom_indicators',
  reminder: 'fin_reminder_dismissed',
};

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
}

function formatBYN(value) {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' Br';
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

  const r = calculate(salary, planExpenses);

  document.getElementById('r1').textContent = formatBYN(r.capital);
  document.getElementById('r2').textContent = formatBYN(r.mandatory);
  document.getElementById('r3').textContent = formatBYN(r.housing);
  document.getElementById('r4').textContent = formatBYN(r.joys);
  document.getElementById('r5').textContent = formatBYN(r.cushion);
  document.getElementById('r6').textContent = formatBYN(r.investments);

  // сохраняем план — он нужен дневнику для потолков
  const capital = parseFloat(document.getElementById('capital').value);
  save(LS.plan, { salary, expenses: planExpenses, capital: isNaN(capital) ? null : capital });
  status.textContent = 'План сохранён — можно вести дневник на вкладке «💸 Дневник трат».';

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

// ===== Графики (этап 5, Chart.js) =====
const MONTH_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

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
    { type: 'bar', label: '🏠 Жильё', data: stats.map((s) => s.housing), backgroundColor: '#1877f2', stack: 'a' },
    { type: 'bar', label: '🎉 Радости', data: stats.map((s) => s.joys), backgroundColor: '#f5a623', stack: 'a' },
    { type: 'bar', label: '🧾 Обязательное', data: stats.map((s) => s.mandatory), backgroundColor: '#43a047', stack: 'a' },
  ];

  if (planTotal !== null) {
    datasets.push({
      type: 'line',
      label: 'План на месяц',
      data: stats.map(() => planTotal),
      borderColor: '#e53935',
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
        x: { stacked: true },
        y: {
          stacked: true,
          ticks: { callback: (v) => v.toLocaleString('ru-RU') + ' Br' },
        },
      },
      plugins: {
        tooltip: {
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
        backgroundColor: ['#1877f2', '#f5a623', '#43a047'],
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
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
renderCategorySelect();
renderHistory();
renderDiary();
renderCustomIndicators();
checkReminder();
