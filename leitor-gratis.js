// Leitura grátis de nota fiscal e cartão de ponto, sem IA paga (04/12/2026).
// Tudo roda no aparelho: texto do PDF (pdf.js, já usado pelo app), código de barras/QR da nota (ZXing),
// texto da foto (Tesseract, em português) e o nome do fornecedor pelo CNPJ (BrasilAPI, dado público).
// Devolve o mesmo formato da leitura com IA (applyResult no index.html) ou null quando não achou nada útil.
// shortcut: foto tremida ou letra à mão lê mal; quem lança sempre confere antes de salvar.
(function () {
  'use strict';
  const LIBS = {
    zxing: 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js',
    tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  };
  const carregado = {};
  const carregar = (n) => carregado[n] || (carregado[n] = new Promise((ok, falha) => {
    const s = document.createElement('script'); s.src = LIBS[n]; s.async = true;
    s.onload = ok; s.onerror = () => { delete carregado[n]; falha(new Error('lib ' + n)); };
    document.head.appendChild(s);
  }));
  const dig = (s) => String(s || '').replace(/\D/g, '');
  const dinheiro = (s) => { const n = Number(String(s).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const dataISO = (d) => { const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(d || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };

  // Chave de acesso da NF-e/NFC-e: 44 dígitos com dígito verificador (módulo 11).
  function chaveValida(c) {
    if (!/^\d{44}$/.test(c)) return false;
    let soma = 0, peso = 2;
    for (let i = 42; i >= 0; i--) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
    const resto = soma % 11; const dv = resto < 2 ? 0 : 11 - resto;
    return dv === Number(c[43]);
  }
  function acharChave(texto) {
    const t = String(texto || '');
    const candidatos = (t.match(/(?:\d[\s.]?){44,}/g) || []).map(dig);
    for (const c of candidatos) for (let i = 0; i + 44 <= c.length; i++) { const k = c.slice(i, i + 44); if (chaveValida(k)) return k; }
    return '';
  }
  // cUF(2) AAMM(4) CNPJ(14) modelo(2) série(3) número(9) tpEmis(1) código(8) DV(1)
  const deChave = (c) => ({ cnpj: c.slice(6, 20), modelo: c.slice(20, 22), serie: String(Number(c.slice(22, 25))), numero: String(Number(c.slice(25, 34))), aamm: c.slice(2, 6) });

  async function nomePorCnpj(cnpj) {
    if (!/^\d{14}$/.test(cnpj)) return '';
    try {
      const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + cnpj, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return '';
      const j = await r.json();
      return String(j.razao_social || j.nome_fantasia || '').trim();
    } catch (_) { return ''; }
  }

  async function lerCodigo(img) {
    try {
      await carregar('zxing');
      const leitor = new ZXing.BrowserMultiFormatReader();
      const r = await leitor.decodeFromImageElement(img);
      return r ? r.getText() : '';
    } catch (_) { return ''; }
  }
  async function lerTexto(img, aviso) {
    await carregar('tesseract');
    aviso && aviso('Lendo o texto da foto (pode levar uns segundos)…');
    const w = await Tesseract.createWorker('por');
    try { const { data } = await w.recognize(img); return data.text || ''; } finally { await w.terminate(); }
  }
  async function imagemDe(blob) {
    const url = URL.createObjectURL(blob);
    const img = new Image(); img.src = url;
    await img.decode();
    return { img, soltar: () => URL.revokeObjectURL(url) };
  }

  function nota(texto, chaveExtra) {
    const t = String(texto || '').replace(/[ \t]+/g, ' ');
    const chave = chaveExtra && chaveValida(chaveExtra) ? chaveExtra : acharChave(t);
    const r = { tipoDocumento: 'nota_fiscal', documento: 'NF-e', numero: '', serie: '', chave, dataEmissao: '', valorTotal: null, emitente: {}, destinatario: {}, itens: [], avisos: [] };
    if (chave) { const c = deChave(chave); r.numero = c.numero; r.serie = c.serie; r.emitente.cnpj = c.cnpj; r.documento = c.modelo === '65' ? 'NFC-e' : 'NF-e'; }
    // Só número na MESMA linha do rótulo: no DANFE a linha de baixo começa pelo frete, e o total é o último dela (bloco abaixo).
    const vt = /VALOR\s*TOTAL\s*DA\s*NOTA[^\d\n]{0,60}?([\d.]{1,12},\d{2})/i.exec(t) || /VALOR\s*A\s*PAGAR[^\d\n]{0,30}?([\d.]{1,12},\d{2})/i.exec(t)
      || /V\.?\s*TOTAL\s*(?:DA\s*)?(?:NF|NOTA)[^\d\n]{0,40}?([\d.]{1,12},\d{2})/i.exec(t);
    if (vt) r.valorTotal = dinheiro(vt[1]);
    if (!r.valorTotal) {
      // DANFE em foto: o rótulo "V. TOTAL DA NOTA" fica numa linha e os valores na linha de baixo; o total é o último da linha.
      const ls = String(texto || '').split(/\n/);
      for (let i = 0; i < ls.length && !r.valorTotal; i++) {
        if (!/TOTAL\s*DA\s*N/i.test(ls[i])) continue;
        for (const l of ls.slice(i + 1, i + 3)) {
          // OCR troca dígito por letra colada no número (T44,25 = 744,25): corrige as trocas comuns e avisa.
          const tokens = l.match(/[A-Za-z|]{0,2}\d{1,3}(?:\.\d{3})*,\d{2}/g);
          if (!tokens) continue;
          const ult = tokens[tokens.length - 1];
          const troca = { T: '7', t: '7', I: '1', l: '1', '|': '1', O: '0', o: '0', S: '5', s: '5', Z: '2', B: '8', G: '6' };
          const letras = (/^[A-Za-z|]+/.exec(ult) || [''])[0];
          const num = letras.split('').map((c) => troca[c] || '').join('') + ult.slice(letras.length);
          r.valorTotal = dinheiro(num);
          if (letras) r.avisos.push('Valor lido de foto pouco nítida: confira com a nota.');
          break;
        }
      }
    }
    const de = /EMISS[ÃA]O[^\d]{0,40}?(\d{2}\/\d{2}\/\d{4})/i.exec(t) || /(\d{2}\/\d{2}\/\d{4})/.exec(t);
    if (de) r.dataEmissao = dataISO(de[1]);
    if (!r.numero) { const n = /N[º°o.]?\s*[:.]?\s*(\d{3}\.\d{3}\.\d{3}|\d{1,9})\b/i.exec(t); if (n) r.numero = String(Number(dig(n[1]))); }
    const rec = /RECEBEMOS\s+DE\s+(.+?)\s+OS\s+PRODUTOS/i.exec(t.replace(/\n/g, ' '));
    if (rec) r.emitente.nome = rec[1].trim();
    if (!r.emitente.cnpj) { const c = /(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/.exec(t); if (c) r.emitente.cnpj = dig(c[1]); }
    // Fatura/duplicatas do DANFE: "001 15/12/2026 674,84" (número, vencimento, valor).
    const fat = /(?:FATURA|DUPLICATA)[\s\S]{0,600}/i.exec(t);
    if (fat) {
      const ps = [...fat[0].matchAll(/(\d{2}\/\d{2}\/\d{4})\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2})/g)]
        .map((m) => ({ vencimento: dataISO(m[1]), valor: dinheiro(m[2]) })).filter((p) => p.vencimento && p.valor);
      if (ps.length) { r.parcelas = ps.slice(0, 24); r.dataVencimento = ps[0].vencimento; }
    }
    if (!r.dataVencimento) { const v = /VENC(?:IMENTO|TO)?\.?\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i.exec(t); if (v) r.dataVencimento = dataISO(v[1]); }
    if (!r.valorTotal) r.avisos.push('Valor não encontrado: confira.');
    if (!chave) r.avisos.push('Chave de acesso não encontrada: confira número e fornecedor.');
    r.confianca = chave && r.valorTotal ? 0.8 : 0.5;
    return (chave || r.valorTotal || r.emitente.cnpj) ? r : null;
  }

  // Cartão de ponto: linhas que começam com o dia e trazem horários (08:00, 8h00, 08.00).
  function ponto(texto, mesPadrao) {
    const linhas = String(texto || '').split(/\n/);
    const dias = [];
    const nomeM = /(?:NOME|FUNCION[ÁA]RIO|EMPREGADO)\s*[:\-]?\s*([A-ZÀ-Ú][A-Za-zÀ-ú ]{4,60})/.exec(texto || '');
    const mesM = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/.exec(texto || '');
    const per = /PER[ÍI]ODO\s*:?\s*\d{2}\/(\d{2})\/(\d{4})/i.exec(texto || '');
    const mes = per ? `${per[2]}-${per[1]}` : mesM ? `${mesM[2]}-${String(mesM[1]).padStart(2, '0')}` : mesPadrao;
    for (const l of linhas) {
      const m = /^\s*(\d{1,2})\b(.*)$/.exec(l);
      if (!m) continue;
      const dia = Number(m[1]); if (dia < 1 || dia > 31) continue;
      const hs = [...m[2].matchAll(/\b([01]?\d|2[0-3])\s*[:h.]\s*([0-5]\d)\b/g)].map((x) => `${x[1].padStart(2, '0')}:${x[2]}`);
      if (!hs.length) continue;
      const d = `${mes}-${String(dia).padStart(2, '0')}`;
      const [entrada = '', saidaAlmoco = '', voltaAlmoco = '', saida = ''] = hs.length === 2 ? [hs[0], '', '', hs[1]] : hs;
      dias.push({ data: d, entrada, saidaAlmoco, voltaAlmoco, saida, obs: '' });
    }
    if (!dias.length && !per) return null;
    return { tipoDocumento: 'cartao_ponto', ponto: { funcionario: nomeM ? nomeM[1].trim() : '', mes, dias }, avisos: [dias.length ? 'Lido sem IA: confira os horários com a foto.' : 'Mês lido; os horários deste cartão não deu para ler, digite olhando a foto.'] };
  }

  /** file: arquivo enviado; texto: texto do PDF (se houver); imagens: páginas do PDF já em imagem; tipo: o que disseram que é. */
  window.leitorGratis = async function (file, texto, imagens, tipo, opt = {}) {
    const aviso = opt.aviso || (() => {});
    const ehPonto = tipo === 'ponto';
    const nomeArq = dig(file && file.name);
    let chaveArq = '';
    for (let i = 0; i + 44 <= nomeArq.length; i++) { const k = nomeArq.slice(i, i + 44); if (chaveValida(k)) { chaveArq = k; break; } }
    let txt = String(texto || '');
    const temTexto = txt.replace(/\s|-|página|\d/g, '').length > 40;
    let codigo = '';
    if (!temTexto || ehPonto) {
      const fonte = (imagens && imagens[0]) || (file && /^image\//.test(file.type) ? file : null);
      if (fonte) {
        const { img, soltar } = await imagemDe(fonte);
        try {
          if (!ehPonto) { aviso('Procurando o código de barras da nota…'); codigo = await lerCodigo(img); }
          txt += '\n' + await lerTexto(img, aviso); // o código de barras não traz valor nem data
        } finally { soltar(); }
      }
    }
    let r = ehPonto ? ponto(txt, opt.mes) : nota(txt, chaveArq || acharChave(codigo) || acharChave(dig(codigo)));
    if (!r && !ehPonto) r = ponto(txt, opt.mes);
    if (r && r.tipoDocumento === 'nota_fiscal' && r.emitente.cnpj && !r.emitente.nome) {
      aviso('Buscando o nome do fornecedor pelo CNPJ…');
      r.emitente.nome = await nomePorCnpj(r.emitente.cnpj);
    }
    return r;
  };
  window.leitorGratis._teste = { chaveValida, acharChave, deChave, nota, ponto };
})();
