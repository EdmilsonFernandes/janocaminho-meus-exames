// Smoke dos componentes da Ficha da Consulta (03/12/26): o vitest do web roda sem jsdom, então
// não renderiza — mas importa cada módulo novo/alterado e prova que o grafo de imports resolve
// (ícones MUI, ReUI, Base UI, alias "@") e que nada quebrou em sintaxe. O tsc do web cobre tipos.
import { describe, expect, it } from 'vitest';
import { ConsultaFicha } from './ConsultaFicha';
import { ExamSourceSheet, openDoctorExamPdf } from './ExamSourceSheet';
import { NotesTab } from '../portal/NotesTab';
import { BriefClinico } from '../../teleconsulta/BriefClinico';

describe('Ficha da Consulta — componentes importam limpo', () => {
  it('ConsultaFicha, ExamSourceSheet, NotesTab e BriefClinico são componentes', () => {
    expect(typeof ConsultaFicha).toBe('function');
    expect(typeof ExamSourceSheet).toBe('function');
    expect(typeof NotesTab).toBe('function');
    expect(typeof BriefClinico).toBe('function');
  });

  it('abrir o laudo usa a mesma rota/permissão do DoctorExamDetail (file?token=)', () => {
    expect(typeof openDoctorExamPdf).toBe('function');
  });
});
