// "Compartilhar → Meus Exames" (Android, 02/12/26) — a leitura do que o nativo entrega.
// O arquivo vem de OUTRO app (WhatsApp, Arquivos, Drive): o que não é PDF ou imagem conhecida, e o
// que passa do limite de envio, fica de fora. O resto do módulo (ponte, download) é no-op no vitest.
import { describe, it, expect } from 'vitest';
import { parseSharedFiles } from './shareTarget';

const MB = 1024 * 1024;

describe('parseSharedFiles', () => {
  it('nada pendente: lista vazia (null, vazio, JSON quebrado, não-lista)', () => {
    expect(parseSharedFiles(null)).toEqual([]);
    expect(parseSharedFiles('')).toEqual([]);
    expect(parseSharedFiles('{quebrado')).toEqual([]);
    expect(parseSharedFiles('{"path":"/x.pdf"}')).toEqual([]);
  });

  it('um PDF: mantém caminho e nome, tipo pela extensão', () => {
    expect(parseSharedFiles(JSON.stringify([{ path: '/data/cache/shared/1_a.pdf', name: 'hemograma.pdf', type: 'application/octet-stream', size: 2048 }])))
      .toEqual([{ path: '/data/cache/shared/1_a.pdf', name: 'hemograma.pdf', type: 'application/pdf', size: 2048 }]);
  });

  it('vários arquivos de uma vez (SEND_MULTIPLE), imagens nos formatos comuns', () => {
    const list = parseSharedFiles(JSON.stringify([
      { path: '/c/shared/9_0.jpg', name: 'IMG-0001.JPEG', size: 300000 },
      { path: '/c/shared/9_1.png', name: 'print.png', size: 12000 },
      { path: '/c/shared/9_2.webp', name: 'foto.webp', size: 500 },
    ]));
    expect(list.map((f) => f.type)).toEqual(['image/jpeg', 'image/png', 'image/webp']);
  });

  it('o tipo sai da EXTENSÃO, nunca do MIME que o outro app declarou', () => {
    // Um app pode declarar image/png para um arquivo que é .pdf (ou o contrário).
    const [a, b] = parseSharedFiles(JSON.stringify([
      { path: '/c/shared/1.pdf', name: 'laudo.pdf', type: 'image/png', size: 10 },
      { path: '/c/shared/2.exe', name: 'virus.exe', type: 'application/pdf', size: 10 },
    ]));
    expect(a?.type).toBe('application/pdf');
    expect(b).toBeUndefined();
  });

  it('fica fora: tipo não aceito, sem caminho, tamanho zero/inválido/maior que 32MB', () => {
    const list = parseSharedFiles(JSON.stringify([
      { path: '/c/shared/1.docx', name: 'receita.docx', size: 10 },
      { path: '', name: 'x.pdf', size: 10 },
      { path: '/c/shared/2.pdf', name: 'vazio.pdf', size: 0 },
      { path: '/c/shared/3.pdf', name: 'sem-tamanho.pdf' },
      { path: '/c/shared/4.pdf', name: 'gigante.pdf', size: 33 * MB },
    ]));
    expect(list).toEqual([]);
  });

  it('no limite exato passa; sem nome ou sem extensão no nome, o arquivo ganha um nome com a extensão certa', () => {
    const list = parseSharedFiles(JSON.stringify([
      { path: '/c/shared/5.pdf', name: 'no-limite.pdf', size: 32 * MB },
      { path: '/c/shared/6.jpg', size: 500 },
      { path: '/c/shared/7.pdf', name: 'exame_sem_extensao', size: 500 },
    ]));
    expect(list).toHaveLength(3);
    expect(list[0]?.name).toBe('no-limite.pdf');
    expect(list[1]?.name).toMatch(/^exame-\d+\.jpg$/);
    expect(list[1]?.type).toBe('image/jpeg');
    expect(list[2]?.name).toBe('exame_sem_extensao.pdf');
  });
});
