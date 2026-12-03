import { describe, it, expect } from 'vitest';
import {
  PATIENT_AGNOSTIC_ROUTES,
  isPatientAgnosticRoute,
  normalizePathname,
  targetAfterPatientSwitch,
} from './patientSwitch';

/**
 * Regra da troca de dependente (PatientSwitcher): rota sem id de registro mantém a tela;
 * exame aberto, chat, teleconsulta, formulário… vão para a Home. Lógica pura — provada aqui.
 */
describe('isPatientAgnosticRoute — trocar de dependente mantém a tela?', () => {
  it('mantém TODAS as rotas declaradas compatíveis (casa cheia, sem esquecimento)', () => {
    for (const route of PATIENT_AGNOSTIC_ROUTES) {
      expect(isPatientAgnosticRoute(route), route).toBe(true);
    }
  });

  it('aceita query string e hash (a busca do app navega para /exams?q=tsh)', () => {
    expect(isPatientAgnosticRoute('/exams?q=tsh')).toBe(true);
    expect(isPatientAgnosticRoute('/lembretes?tab=consultas#hoje')).toBe(true);
  });

  it('ignora barra final e pathname vazio', () => {
    expect(normalizePathname('/vacinas/')).toBe('/vacinas');
    expect(normalizePathname('')).toBe('/');
    expect(normalizePathname('///')).toBe('/');
    expect(isPatientAgnosticRoute('/vacinas/')).toBe(true);
  });

  it('aceita a sub-rota de histórico de medições (sem id de registro)', () => {
    expect(isPatientAgnosticRoute('/medicoes/historico/STEPS')).toBe(true);
    expect(isPatientAgnosticRoute('/medicoes/historico/BLOOD_PRESSURE?from=home')).toBe(true);
  });

  it('manda para a Home: exame aberto, criação de exame e qualquer id dentro de /exams', () => {
    expect(isPatientAgnosticRoute('/exams/abc123/show')).toBe(false);
    expect(isPatientAgnosticRoute('/exams/create')).toBe(false);
    expect(isPatientAgnosticRoute('/exams/abc123')).toBe(false);
  });

  it('manda para a Home: chat, teleconsulta, médicos, perfil, notificações, suporte e afins', () => {
    for (const p of ['/chat', '/teleconsulta/xyz', '/medicos', '/perfil', '/notificacoes', '/suporte', '/suporte/12', '/planos', '/admin', '/doctor', '/entrar', '/medicoes-outras']) {
      expect(isPatientAgnosticRoute(p), p).toBe(false);
    }
  });

  it('não casa por prefixo solto (evita "/exams2" ou "/vacinas-x" passarem)', () => {
    expect(isPatientAgnosticRoute('/exams2')).toBe(false);
    expect(isPatientAgnosticRoute('/vacinas-x')).toBe(false);
    expect(isPatientAgnosticRoute('/medicoeshistorico')).toBe(false);
  });

  it('pathname indefinido/nulo não quebra (vai para a Home)', () => {
    expect(isPatientAgnosticRoute(undefined as unknown as string)).toBe(false);
    expect(isPatientAgnosticRoute(null as unknown as string)).toBe(false);
  });
});

describe('targetAfterPatientSwitch — destino depois da troca', () => {
  it('rota compatível: fica onde está (pathname limpo, sem query)', () => {
    expect(targetAfterPatientSwitch('/vacinas?x=1')).toBe('/vacinas');
    expect(targetAfterPatientSwitch('/')).toBe('/');
  });

  it('rota incompatível: Home', () => {
    expect(targetAfterPatientSwitch('/exams/abc/show')).toBe('/');
    expect(targetAfterPatientSwitch('/chat')).toBe('/');
  });
});
