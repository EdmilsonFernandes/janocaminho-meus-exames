# Extração de exames

> Revisado em 05/12/2026. Os prompts executados vivem em packages/server/src/extraction/claude.ts; este documento explica o fluxo.

## Leitura

PDF com texto usa pdftotext -layout. PDF sem texto suficiente usa OCR por páginas. Fotos usam OCR com pré-processamento.

Foto com OCR insuficiente pode usar leitura dupla por modelos Gemini. Resultados concordantes entram na transcrição; divergências são sinalizadas. Uma leitura isolada não basta. Esse fallback não é envio genérico de PDFs ao relay GLM.

## Estruturação

O texto é enviado para estruturação. As instruções distinguem resultados, referências, data de coleta e página. O perfil não é fixado a uma pessoa de exemplo.

O retorno passa por parsing JSON e schemas. Não há garantia de structured output: há caminhos tolerantes que registram falha do schema e seguem com JSON bruto. O pipeline normaliza nomes, unidades, escalas e referências e aplica verificações antes de persistir.

Laudos copiam achados e conclusões existentes; o fluxo não interpreta diretamente imagens diagnósticas como tomografia.

## Falhas e limites

runExtraction() possui tentativas e timeout, grava falhas amigáveis e chama restituição de upload quando falha definitivamente. O servidor tenta recuperar exames presos em EXTRACTING no boot.

Pedidos, receitas e outros documentos podem receber tratamento de desvio. Incerteza não deve virar valor inventado. Validações e concordância entre modelos reduzem erros, mas não garantem exatidão; conferir o original continua necessário.

## Fontes

- [Pipeline](../server/src/extraction/pipeline.ts)
- [Prompts](../server/src/extraction/claude.ts)
- [Schemas](../server/src/extraction/schemas.ts)
- [Leitura dupla](../server/src/extraction/visionRead.ts)
