import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  GUIDELINE_MAX_CARDS, cardSources, extractSources, guidelineCount, guidelinesBlock, guidelinesContext, matchGuidelines, mergeSources,
} from './guidelines';

// FEATURE C — diretrizes com citação. Testes PUROS (sem DB/LLM): matcher de marcadores,
// bloco de prompt e o parser determinístico de sources [FONTE ANO].

describe('matchGuidelines', () => {
  it('casa por nameCanonical do exame (mesma chave do normalize.ts)', () => {
    const topics = matchGuidelines(['GLICEMIA', 'HEMOGLOBINA_GLICADA']).map((g) => g.topic);
    expect(topics).toContain('glicemia-hba1c');
  });

  it('casa múltiplos temas de uma vez (LDL + TSH)', () => {
    const topics = matchGuidelines(['LDL', 'TSH']).map((g) => g.topic);
    expect(topics).toEqual(expect.arrayContaining(['colesterol-ldl', 'tsh-tireoide']));
  });

  it('casa por texto livre da pergunta, com acento stripado', () => {
    expect(matchGuidelines([], 'minha pressão está alta').map((g) => g.topic)).toContain('pressao-arterial');
    expect(matchGuidelines([], 'como está minha vitamina D?').map((g) => g.topic)).toContain('vitamina-d');
  });

  it('não casa analito sem card (aspecto da urina) nem pergunta sem relação', () => {
    expect(matchGuidelines(['ASPECTO'])).toHaveLength(0);
    expect(matchGuidelines([], 'que horas são?')).toHaveLength(0);
  });

  it('casa os temas novos pelos nomes canônicos reais do banco', () => {
    const de = (...c: string[]) => matchGuidelines(c).map((g) => g.topic);
    expect(de('HEMOGLOBINA')).toContain('hemograma');
    expect(de('PLAQUETAS', 'LEUCOCITOS')).toContain('hemograma');
    expect(de('CREATININA', 'UREIA')).toContain('funcao-renal');
    expect(de('TGO', 'TGP')).toContain('figado');
    expect(de('NITRITO', 'UROBILINOGENIO', 'CORPOS CETONICOS')).toContain('urina');
    expect(de('ACIDO_URICO')).toContain('acido-urico');
    expect(de('INSULINA')).toContain('insulina');
    expect(de('VITAMINA_B12', 'ACIDO FOLICO')).toContain('vitamina-b12');
    expect(de('TESTOSTERONA_TOTAL', 'ESTRADIOL', 'FSH', 'LH', 'SHBG', 'PROLACTINA')).toContain('hormonios');
    expect(de('PCR')).toContain('inflamacao');
    expect(de('PSA TOTAL', 'PSA LIVRE')).toContain('psa');
    expect(de('SODIO', 'POTASSIO', 'MAGNESIO')).toContain('sodio-potassio');
    // ortografia brasileira do triglicerídeos e VLDL com espaço (antes o card só casava "TRIGLICERIDES")
    expect(de('TRIGLICERIDEOS', 'COLESTEROL VLDL', 'COLESTEROL NAO HDL')).toContain('colesterol-ldl');
    expect(de('FERRO SERICO', 'TRANSFERRINA')).toContain('ferro-ferritina');
  });

  it('casa por texto livre da pergunta também nos temas novos', () => {
    const de = (q: string) => matchGuidelines([], q).map((g) => g.topic);
    expect(de('minha creatinina está alta?')).toContain('funcao-renal');
    expect(de('o que significa TGO alto?')).toContain('figado');
    expect(de('tenho anemia?')).toContain('hemograma');
    expect(de('dei uma olhada no meu PSA')).toContain('psa');
    expect(de('minha B12 está no limite')).toContain('vitamina-b12');
  });

  it('bloco nulo sem match e com bullets quando há match', () => {
    expect(guidelinesBlock(matchGuidelines(['ASPECTO']))).toBeNull();
    const block = guidelinesBlock(matchGuidelines(['FERRITINA']));
    expect(block).toMatch(/DIRETRIZES DE SOCIEDADES MÉDICAS/);
    expect(block).toMatch(/ferro-ferritina/);
    expect(block).toMatch(/cite a fonte no formato \[FONTE ANO\]/i);
    expect(block).toMatch(/sem diagnóstico/i);
  });

  it('kill-switch: guidelinesContext desligado não devolve nada', () => {
    const r = guidelinesContext(['GLICEMIA'], 'glicose', false);
    expect(r.block).toBeNull();
    expect(r.topics).toEqual([]);
    expect(r.sources).toEqual([]);
  });

  it('ordem de relevância: tema da pergunta > analito fora da faixa > analito presente; corta no teto', () => {
    // 15 cards casam com estes analitos — o teto evita despejar tudo no prompt
    const TODOS = ['HEMOGLOBINA', 'GLICEMIA', 'LDL', 'TSH', 'CREATININA', 'TGO', 'NITRITO', 'ACIDO_URICO', 'INSULINA', 'VITAMINA_B12', 'TESTOSTERONA_TOTAL', 'PCR', 'PSA TOTAL', 'FERRITINA', 'VITAMINA_D'];
    const comPergunta = matchGuidelines(TODOS, 'minha creatinina está alta?', []);
    expect(comPergunta).toHaveLength(GUIDELINE_MAX_CARDS);
    expect(comPergunta[0].topic).toBe('funcao-renal');

    // sem pergunta: quem está fora da faixa vem antes de quem só está presente
    expect(matchGuidelines(TODOS, undefined, ['PSA TOTAL'])[0].topic).toBe('psa');

    // a pergunta vence o analito fora da faixa
    const ambos = matchGuidelines(TODOS, 'e o meu colesterol?', ['PSA TOTAL']);
    expect(ambos.slice(0, 2).map((g) => g.topic)).toEqual(['colesterol-ldl', 'psa']);
  });

  it('todo card do diretório tem fonte citada nos bullets (o rodapé nunca fica vazio quando um card é usado)', () => {
    const dir = path.resolve(__dirname, '../../knowledge/guidelines');
    const files = fs.readdirSync(dir).filter((x) => x.endsWith('.md'));
    expect(files.length).toBeGreaterThanOrEqual(16);
    for (const f of files) {
      const txt = fs.readFileSync(path.join(dir, f), 'utf8');
      const topic = txt.match(/^topic:\s*(.+)$/m)![1].trim();
      const markers = txt.match(/^markers:\s*(.+)$/m)![1].split(',');
      const own = cardSources(matchGuidelines(markers, undefined, markers).filter((c) => c.topic === topic));
      expect(own.length, f).toBeGreaterThan(0);
    }
    expect(guidelineCount()).toBe(files.length);
  });

  it('fontes dos cards usados vêm dos bullets (nunca do exemplo da instrução) e `sources` acompanha o contexto', () => {
    const fonte = cardSources(matchGuidelines(['CREATININA']));
    expect(fonte.map((s) => s.label)).toEqual(['KDIGO 2024']);
    expect(fonte.every((s) => s.topic === 'funcao-renal')).toBe(true);
    const r = guidelinesContext(['CREATININA'], undefined, true);
    expect(r.sources).toEqual([{ label: 'KDIGO 2024', topic: 'funcao-renal' }]);
    // o exemplo do bloco é a primeira fonte do card usado — não "[SBD 2025]" fixo
    expect(r.block).toContain('[KDIGO 2024]');
    expect(r.block).not.toContain('[SBD 2025]');
  });

  it('mergeSources junta sem repetir, na ordem: primeiro as do contexto, depois as que a IA citou', () => {
    expect(mergeSources([{ label: 'OMS 2011', topic: 'hemograma' }], [{ label: 'SBH 2024', topic: 'ferro-ferritina' }, { label: 'OMS 2011', topic: 'hemograma' }]))
      .toEqual([{ label: 'OMS 2011', topic: 'hemograma' }, { label: 'SBH 2024', topic: 'ferro-ferritina' }]);
    expect(mergeSources(null, undefined, [])).toEqual([]);
  });
});

describe('extractSources (parser determinístico)', () => {
  it('extrai, deduplica e preserva ordem de aparição', () => {
    const out = extractSources('Alvo <7% [SBD 2025]. Já o LDL [SBC 2024] ... e de novo [SBD 2025]');
    expect(out).toEqual([
      { label: 'SBD 2025', topic: 'geral' },
      { label: 'SBC 2024', topic: 'geral' },
    ]);
  });

  it('mapeia o tema pela diretriz ativa que cita aquela sociedade', () => {
    const topics = ['glicemia-hba1c', 'colesterol-ldl'];
    const out = extractSources('HbA1c <7% [SBD 2025]; LDL alto [SBC 2024]; alvo <55 [ESC 2021].', topics);
    expect(out.find((s) => s.label === 'SBD 2025')?.topic).toBe('glicemia-hba1c');
    expect(out.find((s) => s.label === 'SBC 2024')?.topic).toBe('colesterol-ldl');
    expect(out.find((s) => s.label === 'ESC 2021')?.topic).toBe('colesterol-ldl');
  });

  it('ignora colchetes de template/markdown sem ano de fonte', () => {
    expect(extractSources('exames de [mês/ano mais recente] e [não informada no contexto]')).toEqual([]);
    expect(extractSources('[número] 123 (ref 70-99)')).toEqual([]);
    expect(extractSources('')).toEqual([]);
  });

  it('ano fora de 19xx/20xx não é fonte', () => {
    expect(extractSources('conforme [SBC 3024] e [SBD 500]')).toEqual([]);
  });

  it('aceita sociedades multi-palavra curtas', () => {
    const out = extractSources('deficiência <20 ng/mL [SBEM 2024] e reservas baixas [SBH 2024].');
    expect(out.map((s) => s.label)).toEqual(['SBEM 2024', 'SBH 2024']);
  });
});
