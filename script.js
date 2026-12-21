// Этап 3: логика расчётов (6 формул) + история в браузере (localStorage)
const STORAGE_KEY = 'fin_history';

const els = {
  results: document.getElementById('results'),
  status: document.getElementById('status'),
  history: document.getElementById('history'),
  historyList: document.getElementById('history-list'),
  clearBtn: document.getElementById('clear-history'),
};

// --- Формулы по требованиям из PLAN.md ---

function calculate(salary, expenses) {
  return {
    capital: expenses * 300,   // 1. капитал для жизни на доходе (правило 4%)
    mandatory: salary * 0.5,   // 2. потолок обязательных трат (50%)
    housing: salary * 0.35,    // 3. жильё (до 35%)
    joys: salary * 0.05,       // 4. маленькие радости (до 5%)
    cushion: expenses * 3,     // 5. подушка безопасности (3 месяца)
    investments: salary * 0.2, // 6. инвестиции (20% от ЗП)
  };
}

function formatBYN(value) {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' Br';
}

// --- Кнопка «Рассчитать» ---

document.getElementById('calculate').addEventListener('click', () => {
  const salary = parseFloat(document.getElementById('salary').value);
  const expenses = parseFloat(document.getElementById('expenses').value);

  els.results.classList.remove('hidden');

  if (isNaN(salary) || isNaN(expenses) || salary < 0 || expenses < 0) {
    els.status.textContent = 'Введите числа в оба поля (ЗП и траты).';
    return;
  }

  const r = calculate(salary, expenses);

  document.getElementById('r1').textContent = formatBYN(r.capital);
  document.getElementById('r2').textContent = formatBYN(r.mandatory);
  document.getElementById('r3').textContent = formatBYN(r.housing);
  document.getElementById('r4').textContent = formatBYN(r.joys);
  document.getElementById('r5').textContent = formatBYN(r.cushion);
  document.getElementById('r6').textContent = formatBYN(r.investments);

  els.status.textContent = 'Расчёт выполнен, сохранено в историю.';

  saveHistory({ date: new Date().toISOString(), salary, expenses, ...r });
  renderHistory();
});

// --- История (хранится в браузере пользователя, сервер не нужен) ---

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function saveHistory(entry) {
  const history = getHistory();
  history.unshift(entry); // новый расчёт сверху
  localStorage.setItem(STORAGE_KEY, JSON.stringify(history.slice(0, 50)));
}

function renderHistory() {
  const history = getHistory();

  if (history.length === 0) {
    els.history.classList.add('hidden');
    return;
  }

  els.history.classList.remove('hidden');
  els.historyList.innerHTML = '';

  for (const item of history) {
    const li = document.createElement('li');
    const date = new Date(item.date).toLocaleString('ru-RU');
    li.innerHTML =
      `<span class="history-date">${date}</span>` +
      `<span class="history-data">ЗП ${formatBYN(item.salary)} · траты ${formatBYN(item.expenses)}</span>` +
      `<span class="history-result">инвестиции ${formatBYN(item.investments)} · капитал ${formatBYN(item.capital)}</span>`;
    els.historyList.appendChild(li);
  }
}

els.clearBtn.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  renderHistory();
});

// показать историю сразу при открытии страницы
renderHistory();
