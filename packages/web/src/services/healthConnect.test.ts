// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  HC_OWNER_KEY,
  backfillFlagKey,
  bindHealthConnectToCurrentUser,
  isBodyCompositionLinkedForCurrentUser,
  isHealthConnectLinkedForCurrentUser,
  isHealthConnectOwnedByOtherAccount,
  recordHealthAccountBoundary,
  type StorageLike,
} from './healthConnect';

function mkStorage(init: Record<string, string> = {}): StorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>(Object.entries(init));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map),
  };
}

describe('healthConnect — isolamento por conta no mesmo aparelho Android', () => {
  it('conta B criada/logada no aparelho da conta A NÃO puxa nem sincroniza atividades da conta A', () => {
    const st = mkStorage({ user: JSON.stringify({ id: 'user-edmilson', email: 'edmls2008@gmail.com' }) });
    // Conta A conectou o Health Connect no celular
    bindHealthConnectToCurrentUser(st);
    expect(isHealthConnectLinkedForCurrentUser(st, true)).toBe(true);
    expect(backfillFlagKey(st)).toBe('dx-hc-backfill-v1:user-edmilson');

    // Conta A sai do app
    recordHealthAccountBoundary({ prevUserId: 'user-edmilson', nextUserId: null }, st, true);
    st.removeItem('user');

    // Conta B (nova conta fake) entra no MESMO celular, onde Android ainda retorna hasAllPermissions() === true
    recordHealthAccountBoundary({ prevUserId: null, nextUserId: 'user-fake', isNewAccount: true }, st, true);
    st.setItem('user', JSON.stringify({ id: 'user-fake', email: 'fake@teste.com' }));

    expect(isHealthConnectLinkedForCurrentUser(st, true)).toBe(false);
    expect(isBodyCompositionLinkedForCurrentUser(st, true)).toBe(false);
    expect(isHealthConnectOwnedByOtherAccount(st, true)).toBe(true);
    expect(backfillFlagKey(st)).toBe('dx-hc-backfill-v1:user-fake');

    // Quando Conta A volta a logar no aparelho, o vínculo continua sendo dela
    recordHealthAccountBoundary({ prevUserId: 'user-fake', nextUserId: 'user-edmilson' }, st, true);
    st.setItem('user', JSON.stringify({ id: 'user-edmilson', email: 'edmls2008@gmail.com' }));
    expect(isHealthConnectLinkedForCurrentUser(st, true)).toBe(true);
    expect(isHealthConnectOwnedByOtherAccount(st, true)).toBe(false);
  });

  it('migração de APK antigo (sem dx-hc-owner-user-id gravado): logout sela dono anterior e protege conta nova', () => {
    const st = mkStorage({ user: JSON.stringify({ id: 'user-antigo' }) });
    // Antes do update, HC_OWNER_KEY ainda não existia, mas Android já tinha permissão
    expect(st.getItem(HC_OWNER_KEY)).toBeNull();
    // Usuário antigo desloga
    recordHealthAccountBoundary({ prevUserId: 'user-antigo', nextUserId: null }, st, true);
    st.removeItem('user');
    // Novo usuário cadastra no mesmo aparelho
    recordHealthAccountBoundary({ prevUserId: null, nextUserId: 'user-novo', isNewAccount: true }, st, true);
    st.setItem('user', JSON.stringify({ id: 'user-novo' }));

    expect(isHealthConnectLinkedForCurrentUser(st, true)).toBe(false);
    expect(isHealthConnectOwnedByOtherAccount(st, true)).toBe(true);
  });

  it('usuário novo só vincula se tocar explicitamente em Conectar', () => {
    const st = mkStorage({ user: JSON.stringify({ id: 'user-novo' }) });
    recordHealthAccountBoundary({ prevUserId: null, nextUserId: 'user-novo', isNewAccount: true }, st, true);
    expect(isHealthConnectLinkedForCurrentUser(st, true)).toBe(false);
    bindHealthConnectToCurrentUser(st);
    expect(isHealthConnectLinkedForCurrentUser(st, true)).toBe(true);
  });
});
