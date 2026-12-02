/**
 * "Compartilhar → Meus Exames" (Android, 02/12/26).
 *
 * Quem recebe o PDF do exame no WhatsApp tocava em "Compartilhar" e o Meus Exames não aparecia na
 * folha: tinha que baixar, abrir o app e achar o arquivo em "Arquivos". Agora o Android entrega o
 * arquivo ao app (manifest: SEND/SEND_MULTIPLE de PDF e imagem) e ele cai pronto na tela de envio.
 *
 * Fluxo (PUXADO pela página — na partida fria o WebView ainda nem existe quando o intent chega):
 *   1. o nativo copia o arquivo para a pasta privada do app e anota em SharedPreferences
 *      (SystemBridges.kt → ShareBridge);
 *   2. ele dispara `dx:shared-files` (app já aberto) — e a página também puxa uma vez ao iniciar;
 *   3. aqui o arquivo vira File e entra no MESMO handoff do arrastar-e-soltar do painel
 *      (examHandoff), que a tela de envio consome ao montar.
 *
 * No navegador não existe ponte: tudo aqui vira no-op. Nada é enviado sozinho — a pessoa revisa e
 * toca em "enviar" como sempre (consentimento e aviso pré-envio continuam valendo).
 */
import { Capacitor } from '@capacitor/core';
import { token } from '../config';
import { stashExamFiles } from './examHandoff';

const EVENT = 'dx:shared-files';
/** Mesmo limite por arquivo do ExamCreate (MAX_BYTES). */
const MAX_BYTES = 32 * 1024 * 1024;
const TYPE_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};

declare global {
  interface Window {
    /** Injetado pelo APK (MainActivity → ShareBridge.DxShare). */
    DxShare?: { takePending(): string };
  }
}

export interface SharedFile {
  /** Caminho absoluto da cópia na pasta privada do app. */
  path: string;
  name: string;
  type: string;
  size: number;
}

const extOf = (s: string): string => s.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1] ?? '';

/**
 * Lê e valida o JSON que veio do nativo. Pura (testada em shareTarget.test.ts): o arquivo vem de
 * OUTRO app, então só entra o que é PDF ou imagem conhecida e cabe no limite de envio.
 */
export function parseSharedFiles(raw: string | null | undefined): SharedFile[] {
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: SharedFile[] = [];
  for (const it of list) {
    const f = (it ?? {}) as Partial<SharedFile>;
    if (typeof f.path !== 'string' || !f.path) continue;
    // O tipo sai da extensão (nome ou caminho) — nunca confiamos no MIME que o outro app declarou.
    const type = TYPE_BY_EXT[extOf(typeof f.name === 'string' ? f.name : '')] ?? TYPE_BY_EXT[extOf(f.path)];
    if (!type) continue;
    const size = Number(f.size);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_BYTES) continue;
    // Sem extensão no nome (alguns apps não informam): põe a extensão certa para o envio funcionar.
    const name = typeof f.name === 'string' && f.name.trim() ? f.name.trim() : `exame-${Date.now()}`;
    out.push({ path: f.path, name: extOf(name) ? name : `${name}.${type.split('/')[1].replace('jpeg', 'jpg')}`, type, size });
  }
  return out;
}

/**
 * Transforma a cópia privada em File. O WebView lê pelo endereço local do Capacitor
 * (convertFileSrc → `_capacitor_file_`): os bytes vêm direto do disco, sem base64 pela ponte.
 */
export async function readSharedFile(f: SharedFile): Promise<File> {
  const res = await fetch(Capacitor.convertFileSrc(f.path));
  if (!res.ok) throw new Error(`leitura do arquivo falhou (${res.status})`);
  const blob = await res.blob();
  return new File([blob], f.name, { type: f.type });
}

/** Retira do nativo os arquivos pendentes, guarda no handoff da tela de envio e devolve quantos ficaram prontos. */
export async function consumeSharedFiles(): Promise<number> {
  let list: SharedFile[] = [];
  try {
    list = parseSharedFiles(window.DxShare?.takePending?.());
  } catch {
    return 0; // ponte ausente ou falhou: fica para a próxima (o nativo só limpa o que entregou)
  }
  const files: File[] = [];
  for (const f of list) {
    try {
      files.push(await readSharedFile(f));
    } catch {
      /* a cópia já saiu da pasta temporária do sistema */
    }
  }
  if (!files.length) return 0;
  stashExamFiles(files);
  return files.length;
}

function openUploadScreen(): void {
  // Já está na tela de envio? Ela não remonta, mas o próprio stashExamFiles já a avisou (evento
  // exam-files-stashed) e ela resgatou os arquivos na hora. Só navegamos quando está em outra tela.
  if (location.hash.startsWith('#/exams/create')) return;
  location.hash = '#/exams/create';
}

let started = false;
let needsNavigation = false;

/** Liga o recebimento. Chamar uma vez, na montagem do App (ao lado do initDeepLinks). */
export function initShareTarget(): void {
  if (started) return;
  started = true;
  if (!Capacitor.isNativePlatform()) return;

  const flush = () => {
    void consumeSharedFiles().then((n) => {
      if (!n) return;
      if (token()) {
        needsNavigation = false;
        openUploadScreen();
      } else {
        needsNavigation = true; // sem login no momento: os arquivos ficam guardados até a pessoa entrar
      }
    });
  };
  window.addEventListener(EVENT, flush);
  // Partida fria: o Android entrega o compartilhamento antes de a página existir — puxamos uma vez.
  flush();
  window.addEventListener('hashchange', () => {
    if (needsNavigation && token()) {
      needsNavigation = false;
      openUploadScreen();
    }
  });
}
