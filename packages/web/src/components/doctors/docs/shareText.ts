/**
 * "Enviar no WhatsApp": abre o WhatsApp com o texto do documento já digitado, para o médico escolher
 * a conversa. A folha impressa e assinada continua sendo o documento — o texto é só a cópia.
 */

/** Devolve false quando o navegador bloqueou a abertura (aí a tela oferece copiar o texto). */
export async function openWhatsAppText(text: string): Promise<boolean> {
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
      return true;
    }
  } catch { /* web (ou plugin ausente): abre em outra aba */ }
  try { return !!window.open(url, '_blank'); } catch { return false; }
}
