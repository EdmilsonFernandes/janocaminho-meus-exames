import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from 'cn';

/** O texto usa Markdown (cabeçalho, negrito ou lista)? Nota comum digitada pelo médico fica como ele escreveu. */
export const looksLikeMarkdown = (s: string): boolean => /^#{1,4}\s|\*\*[^*]+\*\*|^\s*[-*]\s+\S/m.test(s);

/** Separa o carimbo de IA (Res. CFM) do corpo: ele vira uma linha discreta no fim, não um bloco no meio do texto. */
export function splitAiFooter(md: string): { body: string; footer: string | null } {
  const m = md.match(/\n*(?:---\s*\n)?>\s*📋[^\n]*Res\. CFM[^\n]*\s*$/);
  if (!m || m.index == null) return { body: md, footer: null };
  return { body: md.slice(0, m.index).trimEnd(), footer: m[0].replace(/^[\s\->]+/, '').replace(/^📋\s*/, '').trim() };
}

/** "S (Subjetivo)" → letra em destaque + nome da seção (SOAP fica legível de relance no celular). */
const SOAP_HEAD = /^([SOAP])\s*\(([^)]+)\)\s*$/;

/**
 * Leitura de documento clínico (SOAP, plano, evolução): títulos de seção, listas e negrito
 * formatados, em vez do Markdown cru. `clamp` recolhe textos longos na linha do tempo.
 */
export function ClinicalMarkdown({ text, clamp = false, className }: { text: string; clamp?: boolean; className?: string }) {
  const { body, footer } = useMemo(() => splitAiFooter(text), [text]);
  const long = clamp && body.length > 520;
  const [open, setOpen] = useState(false);
  const heading = (children: React.ReactNode) => {
    const label = Array.isArray(children) ? children.join('') : String(children ?? '');
    const soap = label.match(SOAP_HEAD);
    return (
      <h4 className="m-0 mt-4 mb-1.5 flex items-center gap-2 text-sm font-semibold text-foreground first:mt-0">
        {soap ? <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/12 text-xs font-bold text-primary" aria-hidden="true">{soap[1]}</span> : null}
        <span>{soap ? soap[2] : children}</span>
      </h4>
    );
  };
  return (
    <div className={cn('text-sm leading-relaxed text-foreground', className)}>
      <div className={cn('relative', long && !open && 'max-h-56 overflow-hidden')}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            h1: ({ children }) => heading(children),
            h2: ({ children }) => heading(children),
            h3: ({ children }) => heading(children),
            h4: ({ children }) => heading(children),
            p: ({ children }) => <p className="m-0 mb-2 last:mb-0">{children}</p>,
            ul: ({ children }) => <ul className="m-0 mb-2 flex list-none flex-col gap-1.5 p-0 last:mb-0">{children}</ul>,
            ol: ({ children }) => <ol className="m-0 mb-2 flex list-decimal flex-col gap-1.5 pl-5 last:mb-0">{children}</ol>,
            li: ({ children }) => <li className="relative pl-4 before:absolute before:top-[0.6em] before:left-0.5 before:size-1.5 before:rounded-full before:bg-primary/60 [ol>&]:pl-0 [ol>&]:before:hidden">{children}</li>,
            strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
            em: ({ children }) => <em className="text-muted-foreground">{children}</em>,
            hr: () => <hr className="my-3 border-0 border-t border-solid border-border" />,
            blockquote: ({ children }) => <blockquote className="m-0 my-2 border-0 border-l-2 border-solid border-border pl-3 text-muted-foreground">{children}</blockquote>,
            a: ({ children }) => <span>{children}</span>,
          }}
        >
          {body}
        </ReactMarkdown>
        {long && !open ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-card to-transparent" aria-hidden="true" /> : null}
      </div>
      {long ? (
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-1 min-h-11 cursor-pointer rounded-lg border-0 bg-transparent px-1 text-sm font-semibold text-primary font-[inherit] hover:underline">
          {open ? 'Mostrar menos' : 'Ler tudo'}
        </button>
      ) : null}
      {footer ? <p className="m-0 mt-2 border-0 border-t border-solid border-border/70 pt-2 text-xs text-muted-foreground">{footer}</p> : null}
    </div>
  );
}
