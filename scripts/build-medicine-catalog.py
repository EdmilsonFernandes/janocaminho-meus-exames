#!/usr/bin/env python3
"""
Catálogo de medicamentos da receita do médico (04/12/26).

Gera packages/server/knowledge/medicines/cmed.json a partir da LISTA DE PREÇOS DA CMED (ANVISA),
planilha pública "lista_pmc_AAAAMMDD_*.xlsx" em
https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed/precos

Uso (a CMED republica a lista todo mês):
    python scripts/build-medicine-catalog.py caminho/para/lista_pmc.xlsx

O que entra: só o que é vendido em farmácia e foi comercializado (sai o de uso restrito a hospital
e o que não teve venda). O catálogo é ATALHO DE DIGITAÇÃO do médico — nome, concentração, forma e
tamanho da caixa. Não traz dose, indicação nem preço. Só biblioteca padrão do Python.
"""
import json, re, sys, zipfile, unicodedata
from pathlib import Path
from xml.etree import ElementTree as ET

NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
OUT = Path(__file__).resolve().parent.parent / 'packages' / 'server' / 'knowledge' / 'medicines' / 'cmed.json'


def rows(path):
    z = zipfile.ZipFile(path)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for _, el in ET.iterparse(z.open('xl/sharedStrings.xml')):
            if el.tag == NS + 'si':
                ss.append(''.join(t.text or '' for t in el.iter(NS + 't')))
                el.clear()
    sheet = max((n for n in z.namelist() if n.startswith('xl/worksheets/sheet')), key=lambda n: z.getinfo(n).file_size)

    def col(ref):
        n = 0
        for ch in re.match(r'([A-Z]+)', ref).group(1):
            n = n * 26 + ord(ch) - 64
        return n - 1

    for _, el in ET.iterparse(z.open(sheet)):
        if el.tag == NS + 'row':
            row = {}
            for c in el.findall(NS + 'c'):
                v = c.find(NS + 'v')
                t = c.get('t')
                if t == 'inlineStr':
                    val = ''.join(x.text or '' for x in c.iter(NS + 't'))
                elif v is None:
                    val = ''
                elif t == 's':
                    val = ss[int(v.text)]
                else:
                    val = v.text
                row[col(c.get('r'))] = val
            yield [row.get(i, '') for i in range((max(row) + 1) if row else 0)]
            el.clear()


# (abreviação da CMED, forma por extenso, unidade da dose, via) — a mais longa primeiro.
FORMS = [
    (r'COM\s+REV\s+LIB\s+(PROL|RETARD|MOD|CONTROL)\w*', 'comprimido revestido de liberação prolongada', 'comprimido', 'oral'),
    (r'COM\s+LIB\s+(PROL|RETARD|MOD|CONTROL)\w*', 'comprimido de liberação prolongada', 'comprimido', 'oral'),
    (r'COM\s+REV', 'comprimido revestido', 'comprimido', 'oral'),
    (r'COM\s+ORODIS\w*', 'comprimido orodispersível', 'comprimido', 'oral'),
    (r'COM\s+SUBL\w*', 'comprimido sublingual', 'comprimido', 'sublingual'),
    (r'COM\s+MAST\w*', 'comprimido mastigável', 'comprimido', 'oral'),
    (r'COM\s+EFEV\w*', 'comprimido efervescente', 'comprimido', 'oral'),
    (r'COM\s+VAG\w*', 'comprimido vaginal', 'comprimido', 'vaginal'),
    (r'COM', 'comprimido', 'comprimido', 'oral'),
    (r'CAP\s+(GEL\s+)?MOLE(\s+LIB\s+\w+)?', 'cápsula mole', 'cápsula', 'oral'),
    (r'CAP\s+(GEL\s+)?DURA\s+LIB\s+\w+', 'cápsula de liberação prolongada', 'cápsula', 'oral'),
    (r'CAP(\s+GEL)?(\s+DURA)?', 'cápsula', 'cápsula', 'oral'),
    (r'DRG', 'drágea', 'drágea', 'oral'),
    (r'XPE', 'xarope', 'mL', 'oral'),
    (r'(SOL|SUS)\s+GOT\s+OR|(SOL|SUS)\s+OR\s+GOT', 'gotas', 'gota', 'oral'),
    (r'(PO|PÓ)\s+(P\s+)?SUS\s+OR', 'pó para suspensão oral', 'mL', 'oral'),
    (r'(PO|PÓ)\s+(P\s+)?SOL\s+OR', 'pó para solução oral', 'envelope', 'oral'),
    (r'SUS\s+OR', 'suspensão oral', 'mL', 'oral'),
    (r'SOL\s+OR', 'solução oral', 'mL', 'oral'),
    (r'ELX', 'elixir', 'mL', 'oral'),
    (r'(PO|PÓ)\s+EFEV\w*', 'pó efervescente', 'envelope', 'oral'),
    (r'GRAN\w*', 'granulado', 'envelope', 'oral'),
    (r'PAS(T\w*)?(\s+DURA)?', 'pastilha', 'pastilha', 'oral'),
    (r'(SOL|SUS)\s+GOT\s+OFT|(SOL|SUS)\s+OFT', 'colírio', 'gota', 'oftálmica'),
    (r'POM\s+OFT', 'pomada oftálmica', 'aplicação', 'oftálmica'),
    (r'(SOL|SUS)\s+GOT\s+OTO|(SOL|SUS)\s+OTO\w*', 'solução otológica', 'gota', 'otológica'),
    (r'(SOL|SUS)(\s+SPR)?\s+NAS|SPR\s+NAS', 'spray nasal', 'jato', 'nasal'),
    (r'(SOL|SUS)\s+(P\s+)?INAL\w*|(SUS|SOL)\s+AER|AER|(PO|PÓ)\s+(P\s+)?INAL\w*', 'inalatório', 'jato', 'inalatória'),
    (r'(SOL|SUS|EMU)\s+(DIL\s+)?(INJ|INFUS)|(PO|PÓ)(\s+LIOF)?(\s+(P|SOL|SUS))*\s+(INJ|INFUS)', 'injetável', 'aplicação', 'injetável'),
    (r'CREM\s+VAG', 'creme vaginal', 'aplicação', 'vaginal'),
    (r'CREM(\s+DERM)?', 'creme', 'aplicação', 'tópica'),
    (r'POM(\s+DERM)?', 'pomada', 'aplicação', 'tópica'),
    (r'GEL', 'gel', 'aplicação', 'tópica'),
    (r'LOC\w*', 'loção', 'aplicação', 'tópica'),
    (r'XAMP\w*', 'xampu', 'aplicação', 'tópica'),
    (r'SOL(\s+SPR)?\s+(TOP|CAPI|DERM)\w*', 'solução tópica', 'aplicação', 'tópica'),
    (r'ADES\s+TRANSD\w*', 'adesivo transdérmico', 'adesivo', 'transdérmica'),
    (r'SUP\w*', 'supositório', 'supositório', 'retal'),
    (r'OVL|OVU\w*', 'óvulo', 'óvulo', 'vaginal'),
]
FORMS = [(re.compile(r'\b(?:' + p + r')\b'), label, unit, route) for p, label, unit, route in FORMS]
UNITS = {'MG': 'mg', 'MCG': 'mcg', 'G': 'g', 'ML': 'mL', 'L': 'L', 'UI': 'UI', 'KG': 'kg', 'MEQ': 'mEq', 'MMOL': 'mmol', 'U': 'U'}
SMALL = {'de', 'do', 'da', 'dos', 'das', 'e', 'com', 'em', 'para', 'a', 'o'}


def nice_units(s):
    s = re.sub(r'\s+', ' ', s).strip(' ,;-')
    s = re.sub(r'(\d)([A-Za-z])', r'\1 \2', s)  # "500MG" -> "500 MG"
    return re.sub(r'[A-Za-zÀ-ú]+', lambda m: UNITS.get(m.group(0).upper(), m.group(0).lower()), s)


def title(s):
    words = re.sub(r'\s+', ' ', s.strip()).lower().split(' ')
    return ' '.join(w if (i and w in SMALL) else (w[:1].upper() + w[1:]) for i, w in enumerate(words))


def parse_presentation(raw):
    a = re.sub(r'\s+', ' ', raw.upper()).strip()
    form = unit = route = ''
    conc = ''
    best = None
    for rx, label, u, r in FORMS:
        m = rx.search(a)
        if m and (best is None or m.start() < best[0].start()):
            best = (m, label, u, r)
    if best:
        m, form, unit, route = best
        conc = nice_units(a[:m.start()])
    qty = None
    qunit = 'un'
    packs = re.findall(r'\bX\s*([\d.,]+)\s*(ML|G|MG|L|DOSES?|UI)?\b', a)
    if packs:
        n, u = packs[-1]
        try:
            qty = float(n.replace('.', '').replace(',', '.')) if ',' in n else float(n)
        except ValueError:
            qty = None
        qunit = {'ML': 'mL', 'G': 'g', 'MG': 'mg', 'L': 'L', 'DOSE': 'doses', 'DOSES': 'doses', 'UI': 'UI'}.get(u, 'un')
        if qty is not None and qty == int(qty):
            qty = int(qty)
    return conc, form, unit, route, qty, qunit


def fold(s):
    return unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode().lower()


def tarja_code(t):
    t = fold(t)
    if 'preta' in t:
        return 'P'  # notificação de receita
    if 'restri' in t:
        return 'R'  # venda com retenção de receita
    if 'vermelha' in t:
        return 'V'
    return ''


def main(path):
    products = {}
    header = None
    total = kept = 0
    for r in rows(path):
        if header is None:
            up = [str(x).upper() for x in r]
            if any('SUBST' in x for x in up) and any('APRESENTA' in x for x in up):
                header = {name.strip(): i for i, name in enumerate(up)}
            continue
        total += 1
        get = lambda key: next((r[i] for name, i in header.items() if name.startswith(key) and i < len(r)), '')
        if fold(get('RESTRIÇÃO HOSPITALAR')).startswith('sim') or not fold(get('COMERCIALIZAÇÃO')).startswith('sim'):
            continue
        product, substance, raw = get('PRODUTO').strip(), get('SUBSTÂNCIA').strip(), get('APRESENTAÇÃO').strip()
        if not product or not raw:
            continue
        conc, form, unit, route, qty, qunit = parse_presentation(raw)
        if not form:
            continue  # apresentação que não sabemos ler: fica de fora (o médico escreve à mão)
        kept += 1
        key = fold(product)
        p = products.setdefault(key, {'p': title(product), 's': title(substance.replace(';', ' + ')), 't': '', 'j': '', 'a': {}})
        tipo = fold(get('TIPO DE PRODUTO'))
        if tipo.startswith('gen'):
            p['t'] = 'G'
        elif not p['t']:
            p['t'] = 'S' if tipo.startswith('sim') else 'R' if tipo.startswith('novo') else ''
        tj = tarja_code(get('TARJA'))
        if 'PRV'.index(tj or 'V') < 'PRV'.index(p['j'] or 'V') or not p['j']:
            p['j'] = tj if (tj and ('PRV'.index(tj) < 'PRV'.index(p['j'] or 'V') or not p['j'])) else p['j']
        ak = (conc, form)
        a = p['a'].setdefault(ak, {'c': conc, 'f': form, 'u': unit, 'r': route, 'q': set(), 'qu': qunit})
        if qty:
            a['q'].add(qty)
    out = []
    for p in sorted(products.values(), key=lambda x: fold(x['p'])):
        pres = [{'c': a['c'], 'f': a['f'], 'u': a['u'], 'r': a['r'], 'q': sorted(a['q'])[:8], 'qu': a['qu']} for a in p['a'].values()]
        pres.sort(key=lambda a: (a['f'], a['c']))
        out.append({'p': p['p'], 's': p['s'], 't': p['t'], 'j': p['j'], 'a': pres[:24]})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({'source': 'CMED/ANVISA - lista de preços (PMC)', 'file': Path(path).name, 'items': out}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'linhas lidas: {total} · apresentações aproveitadas: {kept} · produtos: {len(out)} · arquivo: {OUT} ({OUT.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
