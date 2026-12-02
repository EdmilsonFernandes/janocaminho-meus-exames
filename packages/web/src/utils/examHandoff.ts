/**
 * Handoff de arquivos → tela de envio.
 * O dashboard vazio tem zona de drag&drop real (first-exam flow): quem solta um PDF lá não pode
 * perder o arquivo ao navegar. O MESMO caminho é usado pelo "Compartilhar → Meus Exames" do
 * Android (utils/shareTarget.ts). File não vive em rota/sessionStorage — vive aqui, em memória do
 * módulo, e o ExamCreate consome no mount (1× só, depois limpa).
 */
let pending: File[] = [];

/** Avisado sempre que chegam arquivos: se a tela de envio JÁ estiver aberta (ela não remonta),
 *  ela resgata na hora em vez de esperar o próximo mount. */
export const EXAM_FILES_STASHED = 'exam-files-stashed';

/** Guarda arquivos soltos no dashboard (ou vindos de "Compartilhar" de outro app). */
export const stashExamFiles = (files: File[] | FileList | null) => {
  if (!files) return 0;
  const arr = Array.from(files);
  pending = arr;
  if (arr.length && typeof window !== 'undefined') window.dispatchEvent(new Event(EXAM_FILES_STASHED));
  return arr.length;
};

/** ExamCreate: resgata (e limpa) arquivos pendentes do handoff. */
export const takeExamFiles = (): File[] => {
  const arr = pending;
  pending = [];
  return arr;
};
