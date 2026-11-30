/** Categorias do lançamento em Gastos (tela Expenses.tsx) — a mesma lista dos filtros e do formulário. */
export const EXPENSE_CATEGORIES = ['Exame', 'Consulta', 'Farmácia', 'Procedimento', 'Outro'] as const;

/** Categoria pelas palavras da descrição. É só a sugestão inicial: quem decide é a pessoa no formulário. */
export function detectExpenseCategory(text: string): string | null {
  const s = text.trim();
  if (!s) return null;
  if (
    /farm[aá]cia|rem[eé]dio|medicamento|droga|drogaria|durateston|duratesteron|deposteron|cipionato|enantato|masteron|ozempic|mounjaro|comprimido|caixa|vitamina|suplemento/i.test(
      s
    )
  ) {
    return 'Farmácia';
  }
  if (
    /endoscopia|colonoscopia|cirurgia|procedimento|bi[oó]psia|infiltra[çc][aã]o|laser|cauteriza/i.test(
      s
    )
  ) {
    return 'Procedimento';
  }
  if (
    /consulta|retorno|m[eé]dico|psic[oó]log|nutricion|dentista|odonto|psiquiatra|cardiolog|endocrinolog|urolog|ginecolog|dermatolog/i.test(
      s
    )
  ) {
    return 'Consulta';
  }
  if (
    /exame|raio.?x|resson[aâ]ncia|tomografia|ultrassom|hemograma|sangue|laborat[oó]rio|check.?up|eletro|ecocardiograma/i.test(
      s
    )
  ) {
    return 'Exame';
  }
  return null;
}
