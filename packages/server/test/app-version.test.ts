// Versão do app (30/11): a tela de atualização obrigatória mostra a versão mais nova que o próprio servidor
// foi buildado. Antes a resposta caía num número fixo ("1.4.15") porque o build.gradle não existe na imagem.
import { describe, it, expect } from 'vitest';
import { api } from './helpers';
import { APP_BUILD_INFO } from '../src/generated/buildInfo';

describe('/api/app/version', () => {
  it('público; latest é a versão do build-info do servidor, nunca o fallback fixo', async () => {
    const r = await api().get('/api/app/version');
    expect(r.status).toBe(200);
    expect(APP_BUILD_INFO.version).toMatch(/^\d+\.\d+/); // o gerador roda antes dos testes
    expect(r.body.latest).toBe(APP_BUILD_INFO.version);
    expect(r.body.latest).not.toBe('1.4.15');
    expect(typeof r.body.minRequired).toBe('string');
  });

  it('latestCode é o versionCode do build quando existe, senão null (nunca NaN nem 0)', async () => {
    const r = await api().get('/api/app/version');
    const n = Number(APP_BUILD_INFO.versionCode);
    expect(r.body.latestCode).toBe(Number.isFinite(n) && n > 0 ? n : null);
  });
});
