import { config } from '../config';
import { prisma } from '../prisma';
import { stampNotificationData } from '@meus-exames/shared';

/** Tópico Firebase dos nudges de saúde (criar no console Firebase com este nome). */
export const PUSH_TOPIC = 'dr_exame_nudges';

let messaging: any = null;
let initTried = false;

/** Inicializa firebase-admin de forma preguiçosa (só se houver service account configurado). */
async function getMessaging(): Promise<any | null> {
  if (messaging) return messaging;
  if (initTried) return null;
  initTried = true;
  const path = config.firebaseServiceAccountPath;
  if (!path) {
    console.warn('[push] FIREBASE_SERVICE_ACCOUNT_PATH não configurado — push desativado');
    return null;
  }
  try {
    const fs = await import('fs');
    if (!fs.existsSync(path)) {
      console.warn(`[push] service account não encontrado em: ${path}`);
      return null;
    }
    const appMod = await import('firebase-admin/app');
    const msgMod = await import('firebase-admin/messaging');
    const serviceAccount = JSON.parse(fs.readFileSync(path, 'utf8'));
    appMod.initializeApp({ credential: appMod.cert(serviceAccount) });
    messaging = msgMod.getMessaging();
    console.log('[push] Firebase Messaging inicializado');
    return messaging;
  } catch (e: any) {
    console.error('[push] falha ao inicializar Firebase:', e?.message);
    return null;
  }
}

/** Envia push via FCM para uma lista de tokens. Remove tokens inválidos automaticamente. */
export async function sendPush(tokens: string[], title: string, body: string, data?: Record<string, string>): Promise<void> {
  if (!tokens.length) return;
  const m = await getMessaging();
  if (!m) return;
  // BATCH: processa em chunks de 100 (antes era Promise.all em TODOS os tokens → port exhaustion
  // com 1000+ tokens concorrentes). Limita concorrência sem depender de sendEach (versão firebase-admin).
  for (let i = 0; i < tokens.length; i += 100) {
    const chunk = tokens.slice(i, i + 100);
    await Promise.all(chunk.map(async (token) => {
      try {
        // SEM channel_id 'meus-exames' — o app NÃO cria esse canal → Android 8+ descarta. Sem channel_id,
        // o Android usa o canal padrão (criado pelo Capacitor) → exibe.
        await m.send({ token, notification: { title, body }, data: data ?? {}, android: { priority: 'high' } });
      } catch (e: any) {
        if (e?.code === 'messaging/registration-token-not-registered') {
          await prisma.deviceToken.delete({ where: { token } }).catch(() => {});
        } else {
          console.error('[push] erro ao enviar para token:', e?.message);
        }
      }
    }));
  }
}

/** Dispara push para todos os dispositivos de um usuário + SALVA como notificação in-app.
 *
 *  O destino do toque (`route`) é carimbado AQUI, uma única vez, para tudo que passa por esta função
 *  (03/12/26): a notificação gravada e o push levam a mesma rota, e também em `link` para os app já
 *  instalados, que só liam esse nome. Ver `stampNotificationData` (pacote shared). */
export async function sendPushToUser(userId: string, title: string, body: string, data?: Record<string, string>): Promise<void> {
  // Salva como notificação in-app (aparece na central do app, independente do push chegar ou não).
  // Persiste o payload `data` inteiro (reminderId/offset/examId...) — a central e o dedup dependem disso.
  const payload = stampNotificationData(data);
  try {
    await prisma.notification.create({ data: { userId, type: payload.type, title, body, data: payload } });
  } catch { /* não bloqueia o push se falhar */ }
  const tokens = await prisma.deviceToken.findMany({ where: { userId }, select: { token: true } });
  if (!tokens.length) console.warn(`[push] sem device token p/ usuário ${userId} — push NÃO enviado (só notificação in-app). O app precisa registrar o token FCM no login.`);
  await sendPush(tokens.map((t) => t.token), title, body, payload);
}

/** Inscreve tokens num tópico (best-effort — só ativa com Firebase Admin configurado). */
export async function subscribeToTopic(tokens: string[], topic: string = PUSH_TOPIC): Promise<void> {
  if (!tokens.length) return;
  const m = await getMessaging();
  if (!m) return;
  try { await m.subscribeToTopic(tokens, topic); } catch (e: any) { console.warn('[push] subscribeToTopic falhou:', e?.message); }
}
