/** Dicas do login (prod 01/12/26: e-mails como "@gotmail.com" e CRM digitado no login de
 *  paciente apareciam nas falhas de login). Funções puras: testadas em loginHints.test.ts. */

const DOMAINS = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'yahoo.com.br', 'icloud.com', 'live.com', 'bol.com.br', 'uol.com.br', 'terra.com.br', 'hotmail.com.br', 'outlook.com.br', 'ig.com.br', 'globo.com', 'msn.com', 'me.com', 'ymail.com', 'protonmail.com', 'proton.me', 'live.com.br', 'r7.com', 'zipmail.com.br'];

/** Distância de edição (Levenshtein) — domínios são curtos, custo irrelevante. */
function dist(a: string, b: string): number {
  const m = a.length, n = b.length;
  const row = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[n];
}

/** "ana@gotmail.com" → "ana@hotmail.com". null quando o domínio já é conhecido ou não há
 *  nada parecido (até 2 letras de diferença). */
export function suggestEmailFix(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return null;
  const user = email.slice(0, at);
  const domain = email.slice(at + 1).replace(/\.+$/, '').replace(/,/g, '.');
  if (DOMAINS.includes(domain)) return domain === email.slice(at + 1) ? null : `${user}@${domain}`;
  let best: string | null = null;
  // domínio curto tolera 1 letra; longo, 2 (evita "corrigir" domínio real parecido)
  let bestD = domain.length >= 9 ? 3 : 2;
  for (const d of DOMAINS) {
    const k = dist(domain, d);
    if (k < bestD) { bestD = k; best = d; }
  }
  return best ? `${user}@${best}` : null;
}

/** Parece um CRM (ex.: "116739", "116739-SP", "CRM 116739/SP") e não um e-mail. */
export function looksLikeCrm(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.includes('@')) return false;
  return /^(crm\s*[-/]?\s*)?\d{4,7}(\s*[-/ ]\s*[a-z]{2})?$/i.test(s);
}
