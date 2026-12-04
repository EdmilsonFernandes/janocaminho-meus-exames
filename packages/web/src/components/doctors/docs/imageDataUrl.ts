/**
 * Imagem que o médico escolhe (logo do consultório, assinatura) reduzida no próprio aparelho e
 * devolvida como imagem embutida. Ela viaja dentro de cada documento impresso, então precisa ser
 * leve: passa por uma escada de tamanhos até caber no limite.
 */

/** Limite para caber no que o servidor aceita com folga. */
export const MAX_IMAGE_CHARS = 380_000;

type Step = readonly [maxWidth: number, type: 'image/png' | 'image/jpeg'];

export async function fileToDataUrl(file: File, steps: readonly Step[], maxHeight: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('img')); i.src = url; });
    const draw = (maxW: number, type: 'image/png' | 'image/jpeg') => {
      const k = Math.min(1, maxW / img.naturalWidth, maxHeight / img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('canvas');
      if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL(type, 0.86);
    };
    for (const [w, t] of steps) {
      const out = draw(w, t);
      if (out.length <= MAX_IMAGE_CHARS) return out;
    }
    throw new Error('big');
  } finally { URL.revokeObjectURL(url); }
}

/** Logo do timbrado: até 520px de largura. PNG mantém o fundo transparente; pesado, cai para JPEG. */
export const fileToLogo = (file: File): Promise<string> => fileToDataUrl(file, [[520, 'image/png'], [520, 'image/jpeg'], [320, 'image/jpeg']], 320);

/** Assinatura: mais larga que o logo e em PNG até onde dá (a transparência deixa a assinatura sobre a linha). */
export const fileToSignature = (file: File): Promise<string> => fileToDataUrl(file, [[900, 'image/png'], [640, 'image/png'], [420, 'image/jpeg']], 340);
