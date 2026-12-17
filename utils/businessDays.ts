// Dias úteis para o vencimento das mensalidades.
// Considera fim de semana e os feriados NACIONAIS (fixos + Carnaval, Sexta-feira Santa e Corpus Christi).
// Feriados municipais/estaduais não entram.

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher).
const easterSunday = (year: number) => {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
};

const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

const cache = new Map<number, Set<string>>();
export const nationalHolidays = (year: number): Set<string> => {
  const hit = cache.get(year);
  if (hit) return hit;
  const easter = easterSunday(year);
  const set = new Set<string>([
    `${year}-01-01`, // Confraternização Universal
    `${year}-04-21`, // Tiradentes
    `${year}-05-01`, // Dia do Trabalho
    `${year}-09-07`, // Independência
    `${year}-10-12`, // Nossa Senhora Aparecida
    `${year}-11-02`, // Finados
    `${year}-11-15`, // Proclamação da República
    `${year}-11-20`, // Consciência Negra
    `${year}-12-25`, // Natal
    iso(addDays(easter, -48)), // Carnaval (segunda)
    iso(addDays(easter, -47)), // Carnaval (terça)
    iso(addDays(easter, -2)),  // Sexta-feira Santa
    iso(addDays(easter, 60)),  // Corpus Christi
  ]);
  cache.set(year, set);
  return set;
};

export const isBusinessDay = (d: Date) => {
  const wd = d.getDay();
  return wd !== 0 && wd !== 6 && !nationalHolidays(d.getFullYear()).has(iso(d));
};

// Vencimento do mês: o dia do plano (limitado ao último dia do mês) ou o próximo dia útil.
// A mensalidade nunca sai do próprio mês: se o próximo dia útil já for no mês seguinte
// (ex.: dia 31 caindo num sábado), vence no último dia útil do mês.
export const tuitionDueDate = (year: number, month: number, dueDay: number): string => {
  const lastDay = new Date(year, month, 0).getDate();
  const start = new Date(year, month - 1, Math.min(Math.max(1, dueDay || 10), lastDay));
  let d = start;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  if (d.getMonth() !== month - 1) {
    d = start;
    while (!isBusinessDay(d)) d = addDays(d, -1);
  }
  return iso(d);
};
