// Setup global dos testes: roda antes de cada arquivo de teste.
// 1) seta o ENV apontando pro DB de teste (dotenv em config.ts NÃO sobrescreve vars já setadas)
// 2) registra mocks dos módulos externos (IA, S3, SMTP, extração) — zero chamada externa
// 3) stub de fetch global p/ o Mercado Pago
import { vi } from 'vitest';

// --- ENV (antes de qualquer import que leia env: config.ts, prisma.ts) ---
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://meus_exames:meus_exames_dev@127.0.0.1:5433/meus_exames_test?schema=public';
process.env.JWT_SECRET = 'test-secret';
process.env.MP_ACCESS_TOKEN = 'test-token'; // hasMercadoPago() = true → webhook/checkout testáveis
process.env.ASAAS_API_KEY = 'asaas-test-key'; // hasAsaas() = true → POST /billing/pay-card (cartão inline) testável; PAYMENT_PROVIDER segue 'mp' → PIX dos outros testes não muda
process.env.OPENPIX_APP_ID = 'openpix-test-appid'; // hasOpenPix() = true e DETERMINÍSTICO (sem .env local vazando) → verificação server-side do webhook OpenPix testável (fetch global mockado)
process.env.WEB_ORIGIN = 'http://localhost:5173';
// Google Sign-in: /auth/google retorna 500 "não configurado" sem esta var. No CI não há .env,
// então setamos um valor de teste (mantém o real se já estiver no ambiente — ex.: dev local).
process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'test-google-client-id.apps.googleusercontent.com';
// externais DESLIGADOS (vazios) — mesmo se .env tiver creds reais, dotenv não sobrescreve.
process.env.ANTHROPIC_API_KEY = '';
process.env.S3_BUCKET = '';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.UAIID_API_KEY = ''; // KYC: nunca chamar o UaiID real nos testes (o .env local tem a chave de dev)
process.env.UAIID_WEBHOOK_SECRET = '';
process.env.UAIID_BASE_URL = ''; // testes comparam a URL padrão (https://api.uaiid.com.br)
process.env.UAIID_RETURN_URL = ''; // e o return_url padrão
process.env.UAIID_VERIFY_BASE_URL = ''; // e a origem padrão da tela de validação (https://uaiid.com.br)
process.env.UPLOAD_DIR = './data/test-exams';
process.env.PHOTOS_DIR = './data/test-photos';
process.env.AGENT_DIR = './data/test-agent';
process.env.TELECONSULTA_DIR = './data/test-teleconsultas'; // F3: áudio efêmero das teleconsultas (testes escrevem aqui)

// --- MOCKS de módulos externos (valem para TODOS os testes) ---

// E-mail: no-op silencioso (register/otp chamam sendEmail).
vi.mock('../src/utils/mailer', () => ({
  sendEmail: vi.fn().mockResolvedValue({ sent: true }),
}));

// Storage: esconde IO de disco/S3; mantém patientSlug/mediaTypeFromRef reais (puras).
vi.mock('../src/utils/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/storage')>();
  return {
    ...actual,
    saveExamFile: vi.fn().mockResolvedValue('test-ref.pdf'),
    savePatientPhoto: vi.fn().mockResolvedValue('test-photo.jpg'),
    resolveExamFile: vi.fn().mockResolvedValue({ kind: 'file', file: 'test.pdf' }),
    resolvePatientPhoto: vi.fn().mockResolvedValue({ kind: 'file', file: 'test.jpg' }),
    deleteExamFile: vi.fn().mockResolvedValue(undefined),
    readExamFile: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4 mock')),
  };
});

// Extração assíncrona (fire-and-forget no upload) — no-op. Preserva o resto do módulo
// (dedupeIntraDoc etc.) via importOriginal — assim testes de funções puras do pipeline funcionam.
vi.mock('../src/extraction/pipeline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/extraction/pipeline')>();
  return { ...actual, runExtraction: vi.fn().mockResolvedValue(undefined) };
});

// IA de saúde: respostas canned.
vi.mock('../src/analysis/health-summary', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual, // preserva exports reais (ex.: coerceComparativo) — só sobrescreve o que segue
    generateHealthSummary: vi.fn().mockResolvedValue({
      summary: { overall: 'ok' },
      contentMd: '# Resumo de teste',
      modelUsed: 'glm-4.6',
      usage: { input_tokens: 10, output_tokens: 20 },
    }),
    generateConsolidatedSummary: vi.fn().mockResolvedValue({
      summary: { overall: 'ok' },
      contentMd: '# Relatório consolidado de teste',
      modelUsed: 'glm-4.6',
      usage: { input_tokens: 30, output_tokens: 40 },
    }),
    loadExamContext: vi.fn().mockResolvedValue({
      title: 'Hemograma',
      kind: 'LAB_PANEL',
      items: [],
      patient: { clinicalProfile: '' },
    }),
    renderSummaryMd: vi.fn().mockReturnValue('# md'),
  };
});

// Chat SSE: encerra a resposta e devolve texto canned.
vi.mock('../src/analysis/chat', async () => {
  // O aviso fixo de emergência usa o texto REAL (pacote shared) no mesmo formato do servidor —
  // o comportamento do streamChat verdadeiro é coberto em chat-emergency-stream.test.ts.
  const { emergencyGuidance } = await import('@meus-exames/shared');
  return {
    streamChat: vi.fn(async ({ res }: any) => {
      if (res.setHeader) res.setHeader('Content-Type', 'text/event-stream');
      if (res.write) res.write('data: {"delta":"resposta de teste"}\n\n');
      if (res.end) res.end();
      return { text: 'Resposta de teste do Dr. Exame.', model: 'glm-4.6' };
    }),
    streamEmergencyOnly: (res: any, kinds: readonly ('emergency' | 'crisis')[]) => {
      const text = emergencyGuidance(kinds);
      if (res.setHeader) res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      if (res.flushHeaders) res.flushHeaders();
      if (res.write) {
        res.write(`data: ${JSON.stringify({ type: 'emergency', kinds })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'delta', delta: text })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'done', usage: null, model: 'emergency' })}\n\n`);
      }
      if (res.end) res.end();
      return text;
    },
  };
});

// Plano de ação de risco (GLM): canned — não chama a IA nos testes.
vi.mock('../src/analysis/risk-action-plan', () => ({
  generateActionPlan: vi.fn().mockResolvedValue({
    contentMd: '# Plano de ação de teste\n\n- Beba mais água\n- Refazer exame em 3 meses',
    modelUsed: 'glm-4.6',
    usage: { input_tokens: 50, output_tokens: 80 },
    basedOn: { conditionKey: 'diabetes', riskLevel: 'high', findingsCount: 2, assessmentId: 'test' },
  }),
}));

// SOAP médico (GLM): canned.
vi.mock('../src/analysis/doctor-soap', () => ({
  generateSoap: vi.fn().mockResolvedValue({
    contentMd: '## S (Subjetivo)\nPaciente de teste.\n## O (Objetivo)\nGlicemia 168 mg/dL.\n## A (Avaliacao)\nRisco metabolico.\n## P (Plano)\nRepetir exame.',
    modelUsed: 'glm-4.6',
  }),
}));

// Memória do agente (ler/gravar .md) — no-op; patientSlug repassado.
vi.mock('../src/analysis/agent-memory', () => ({
  readPatientMemory: vi.fn().mockReturnValue(''),
  memoryDigest: vi.fn().mockReturnValue(''),
  conversationDigest: vi.fn().mockReturnValue(''),
  appendPatientMemory: vi.fn(),
  appendConversation: vi.fn(),
  saveFullReport: vi.fn(),
  patientSlug: (fullName: string, id: string) => `${(fullName || 'paciente').slice(0, 8)}-${(id || '').slice(-4)}`,
}));

// --- fetch global (Mercado Pago): default genérico; billing tests sobrescrevem por chamada. ---
const defaultResponse = {
  ok: true,
  status: 200,
  json: async () => ({}),
  text: async () => '',
};
// O fetch de verdade fica guardado só para testes AO VIVO opt-in (ex.: chat-economy.live.test.ts,
// que só roda com chave no ambiente). Nenhum teste normal usa.
(globalThis as any).__realFetch ??= globalThis.fetch;
globalThis.fetch = vi.fn(async () => defaultResponse as any) as any;
