import { describe, it, expect } from 'vitest';
import { HUBS, hubFor, hubRoutes } from './HubTabs';

// Menu enxuto (03/12/26): nenhuma tela pode ficar sem caminho. Estas são as 12 telas que saíram
// da lista do menu e passaram a ser alcançadas por aba.
const MOVED = ['/evolucao', '/tendencias', '/linha-do-tempo', '/relatorio', '/medicoes', '/sinais', '/composicao', '/diario', '/saude-mental', '/vacinas', '/despesas', '/conquistas'];

describe('famílias de telas', () => {
  it('toda tela que saiu do menu está em exatamente uma família', () => {
    const all = HUBS.flatMap((h) => h.tabs.map((t) => t.to));
    expect([...all].sort()).toEqual([...MOVED].sort());
    expect(new Set(all).size).toBe(all.length);
  });
  it('acha a família pela rota e pela subrota', () => {
    expect(hubFor('/tendencias')?.hub.id).toBe('evolucao');
    expect(hubFor('/medicoes/historico/peso')).toMatchObject({ active: '/medicoes' });
    expect(hubFor('/saude-mental')?.active).toBe('/saude-mental');
    expect(hubFor('/exams')).toBeNull();
    expect(hubFor('/')).toBeNull();
  });
  it('o item do menu conhece as rotas irmãs', () => {
    expect(hubRoutes('corpo')).toEqual(['/medicoes', '/sinais', '/composicao']);
    expect(hubRoutes('nao-existe')).toEqual([]);
  });
});
