// Этап 2: прототип. Формулы расчётов подключим на этапе 3.
const btn = document.getElementById('calculate');
const results = document.getElementById('results');
const status = document.getElementById('status');

btn.addEventListener('click', () => {
  const salary = parseFloat(document.getElementById('salary').value);
  const expenses = parseFloat(document.getElementById('expenses').value);

  results.classList.remove('hidden');

  if (isNaN(salary) || isNaN(expenses)) {
    status.textContent = 'Заполните оба поля: ЗП и траты в месяц.';
    return;
  }

  status.textContent =
    `Принято: ЗП ${salary} Br, траты ${expenses} Br. Формулы подключим на этапе 3.`;
});
