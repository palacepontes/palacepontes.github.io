// Telas novas do app: conferência do material e aprovação das notas, contas a pagar, preços dos produtos,
// aviso de prejuízo por cliente e importação do extrato do banco (OFX). Usa as funções e o estado do app (S, db, can, go…).
(() => {
  S.confs = S.confs || []; S.confResp = {}; S.precoQ = ''; S.ofx = null;
  for (const k of ['envio', 'lanca', 'gestor', 'admin']) PAPEIS[k].p.conferir = 1;
  PERM_NOMES.conferir = 'Conferir material das notas';
  TABS.push(['conferir', 'Conferir', '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>', () => can('conferir') && !can('ler')]);

  const hojeS = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const maisDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const quem = (id) => (id ? nomeDe(id) : '');
  const qtd = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 3 }));

  /* ===== Conferência ===== */
  // Chamada ao lançar uma nota de compra: cria a conferência (ou liga a que o robô da Receita já criou pela chave).
  window.criarConferencia = async (compraId, c) => {
    if (!c || c.hist) return;
    const ch = dig(c.chave || '');
    const ja = ch.length === 44 && S.confs.find((x) => dig(x.chave || '') === ch);
    if (ja) {
      await db.collection('conferencias').doc(ja.id).update({ compraId });
      if (ja.status !== 'aguardando') await db.collection('compras').doc(compraId).update({ conferencia: ja.status, aprovacao: ja.aprovacao || 'pendente' });
      else await db.collection('compras').doc(compraId).update({ conferencia: 'aguardando', aprovacao: 'pendente' });
      return;
    }
    const itens = (c.itens || []).filter((i) => i && i.produto).map((i) => ({ produto: String(i.produto).slice(0, 160), quant: i.quant == null || i.quant === '' ? null : Number(i.quant), un: i.un || i.unidade || '' }));
    await db.collection('conferencias').doc('cf-' + compraId).set(clean({
      compraId, chave: c.chave || '', fornecedor: c.fornecedor || '', numero: c.numero || '', data: c.data || '', unidade: c.unidade || '',
      itens: itens.length ? itens : [{ produto: 'Nota inteira (itens não lidos)', quant: null, un: '' }],
      status: 'aguardando', aprovacao: 'pendente', criadoEm: nowISO(),
    }));
    await db.collection('compras').doc(compraId).update({ conferencia: 'aguardando', aprovacao: 'pendente' });
  };

  const aguardando = () => S.confs.filter((c) => c.status === 'aguardando').sort((a, b) => (a.data || '').localeCompare(b.data || ''));
  const paraAprovar = () => S.confs.filter((c) => c.status !== 'aguardando' && (c.aprovacao || 'pendente') === 'pendente').sort((a, b) => (a.conferidoEm || '').localeCompare(b.conferidoEm || ''));
  const minhas = () => S.confs.filter((c) => c.status !== 'aguardando' && c.conferidoPor === S.me && (c.aprovacao || 'pendente') === 'pendente');
  const decididas = () => S.confs.filter((c) => c.status !== 'aguardando' && (c.aprovacao || 'pendente') !== 'pendente' && (c.aprovadoEm || c.conferidoEm || '') >= maisDias(hojeS(), -30))
    .sort((a, b) => (b.aprovadoEm || '').localeCompare(a.aprovadoEm || ''));
  const linhaVoltar = (cf) => `<div class="item" style="cursor:default"><span class="ico ${cf.status === 'divergencia' ? 's' : 'e'}">${cf.status === 'divergencia' ? '!' : '✓'}</span>
    <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(cf.fornecedor || 'Fornecedor')}</span><span class="s">${[cf.numero && 'Nota ' + esc(cf.numero),
      cf.status === 'divergencia' ? 'com problema' : cf.status === 'dispensada' ? 'sem conferência' : 'tudo certo',
      cf.aprovacao === 'aprovada' ? 'aprovada' : cf.aprovacao === 'recusada' ? 'recusada' : 'esperando aprovação'].filter(Boolean).join(' · ')}</span></span>
    <span class="r"><button class="btn ghost sm" data-cvoltar="${esc(cf.id)}">Voltar para a conferência</button></span></div>`;
  const compraDe = (cf) => S.compras.find((c) => c.id === cf.compraId);

  function cartaoConferir(cf) {
    const r = (S.confResp[cf.id] = S.confResp[cf.id] || cf.itens.map(() => ({ ok: null, recebido: null, obs: '' })));
    const pronto = r.every((x) => x.ok !== null);
    return `<section class="card"><div><h3 style="font-size:17px">${esc(cf.fornecedor || 'Fornecedor')}</h3>
      <p class="muted" style="margin:2px 0 0">${cf.numero ? 'Nota ' + esc(cf.numero) + ' · ' : ''}${cf.data ? fmtD(cf.data) : ''}${cf.unidade ? ' · ' + esc(cf.unidade) : ''}</p></div>
      <div class="list">${cf.itens.map((it, i) => `<div class="conf-item ${r[i].ok === false ? 'prob' : r[i].ok ? 'ok' : ''}">
        <div><b>${esc(it.produto)}</b>${it.quant != null ? `<div class="muted" style="font-size:14px">Na nota: ${qtd(it.quant)} ${esc(it.un || '')}</div>` : ''}</div>
        <div class="seg"><button type="button" class="e" aria-pressed="${r[i].ok === true}" data-cok="${esc(cf.id)}|${i}">Chegou certo</button><button type="button" class="s" aria-pressed="${r[i].ok === false}" data-cprob="${esc(cf.id)}|${i}">Problema</button></div>
        ${r[i].ok === false ? `<div class="grid2"><input class="inp" inputmode="decimal" placeholder="Quanto chegou" aria-label="Quanto chegou" data-crec="${esc(cf.id)}|${i}" value="${r[i].recebido ?? ''}">
          <input class="inp" placeholder="O que aconteceu (ex.: veio quebrado)" aria-label="O que aconteceu" maxlength="200" data-cobs="${esc(cf.id)}|${i}" value="${esc(r[i].obs || '')}"></div>` : ''}
      </div>`).join('')}</div>
      <button class="btn big" data-cconf="${esc(cf.id)}" ${pronto ? '' : 'disabled'}>${pronto ? 'Confirmar conferência' : 'Marque todos os itens'}</button></section>`;
  }

  function cartaoAprovar(cf) {
    const c = compraDe(cf); const prob = cf.status === 'divergencia';
    return `<section class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><h3 style="font-size:17px">${esc(cf.fornecedor)}</h3>
      <p class="muted" style="margin:2px 0 0">${cf.numero ? 'Nota ' + esc(cf.numero) + ' · ' : ''}${cf.data ? fmtD(cf.data) : ''}${c ? ' · ' + BRL(c.valor) : ''}</p></div>
      <span class="tag ${prob ? 'warn' : 'ok'}">${prob ? 'com problema' : cf.status === 'dispensada' ? 'sem conferência' : 'tudo certo'}</span></div>
      ${cf.conferidoPor ? `<p class="muted" style="margin:0;font-size:14px">Conferido por ${esc(quem(cf.conferidoPor))} em ${fmtD((cf.conferidoEm || '').slice(0, 10))}</p>` : ''}
      ${prob ? `<div class="list">${cf.itens.map((it, i) => { const r = (cf.respostas || [])[i] || {}; return r.ok === false ? `<div class="conf-item prob"><b>${esc(it.produto)}</b>
        <div style="font-size:14px">Na nota: ${qtd(it.quant)} ${esc(it.un || '')}${r.recebido != null ? ` · chegou: <b>${qtd(r.recebido)}</b>` : ''}${r.obs ? ` · ${esc(r.obs)}` : ''}</div></div>` : ''; }).join('')}</div>` : ''}
      ${cf.obsConferencia ? `<div class="warnbox">${esc(cf.obsConferencia)}</div>` : ''}
      <div class="row-btns"><button class="btn" data-caprova="${esc(cf.id)}">Aprovar nota</button><button class="btn ghost" data-crecusa="${esc(cf.id)}">Recusar</button><button class="btn ghost" data-cvoltar="${esc(cf.id)}">Voltar para a conferência</button></div></section>`;
  }

  function vConferir() {
    const ag = aguardando();
    if (!can('ler')) return `<section class="card"><h2 style="font-size:20px">Conferir material</h2><p class="muted" style="margin:0">Quando o material chegar, confira item por item e toque em <b>Confirmar conferência</b>. A nota vai para o administrador aprovar.</p></section>
      ${ag.length ? ag.map(cartaoConferir).join('') : '<section class="card"><div class="empty">Nenhuma nota esperando conferência.</div></section>'}
      ${minhas().length ? `<section class="card"><h3 style="font-size:16px">Você já conferiu</h3><p class="muted" style="margin:0;font-size:14px">Marcou errado? Volte a nota para a conferência enquanto o administrador não aprovou.</p>
        <div class="list">${minhas().map(linhaVoltar).join('')}</div></section>` : ''}`;
    const ap = paraAprovar();
    return `<div class="row-btns"><button class="btn ghost sm" data-go="inicio">‹ Início</button></div>
      <section class="card"><h2 style="font-size:20px">Aprovar notas (${ap.length})</h2><p class="muted" style="margin:0">Notas já conferidas por quem recebeu o material. Aprovada, a nota entra nas contas a pagar; recusada, fica marcada para devolver ou cobrar do fornecedor.</p></section>
      ${ap.map(cartaoAprovar).join('') || '<section class="card"><div class="empty">Nada para aprovar agora.</div></section>'}
      <section class="card"><h3 style="font-size:16px">Esperando conferência (${ag.length})</h3>${ag.length ? `<div class="list">${ag.map((cf) => `<div class="item" style="cursor:default"><span class="ico s">…</span>
        <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(cf.fornecedor)}</span><span class="s">${cf.numero ? 'Nota ' + esc(cf.numero) + ' · ' : ''}${cf.data ? fmtD(cf.data) : ''} · ${cf.itens.length} ${cf.itens.length === 1 ? 'item' : 'itens'}</span></span>
        <span class="r"><button class="btn ghost sm" data-csem="${esc(cf.id)}">Aprovar sem conferir</button></span></div>`).join('')}</div>` : '<div class="empty">Nenhuma.</div>'}
        ${can('conferir') && ag.length ? `<details class="more"><summary>Conferir eu mesmo</summary>${ag.map(cartaoConferir).join('')}</details>` : ''}</section>
      ${decididas().length ? `<section class="card"><details class="more"><summary>Já decididas nos últimos 30 dias (${decididas().length})</summary><div class="list">${decididas().map(linhaVoltar).join('')}</div></details></section>` : ''}`;
  }

  /* ===== Contas a pagar ===== */
  function contasAPagar() {
    const out = [];
    for (const c of S.compras) {
      if (c.hist || c.pagoAgora || c.aprovacao === 'recusada') continue;
      let pago = paidOf(c.id);
      const parts = (c.parcelas || []).filter((p) => p && p.valor).map((p) => ({ venc: p.vencimento || c.vencimento || c.data, valor: parseMoney(p.valor) }));
      const lista = parts.length ? parts : [{ venc: c.vencimento || c.data, valor: Number(c.valor) || 0 }];
      lista.sort((a, b) => (a.venc || '').localeCompare(b.venc || ''));
      for (const p of lista) {
        const usa = Math.min(pago, p.valor); pago = r2(pago - usa);
        const falta = r2(p.valor - usa);
        if (falta > 0.05) out.push({ compraId: c.id, fornecedor: c.fornecedor, cnpj: c.cnpj, numero: c.numero, venc: p.venc || '', valor: falta, aprovacao: c.aprovacao || 'aprovada', parcela: parts.length > 1 });
      }
    }
    return out.sort((a, b) => (a.venc || '').localeCompare(b.venc || ''));
  }
  function grupos(l) {
    const h = hojeS(), sem = maisDias(h, 7), soma = (a) => r2(a.reduce((s, x) => s + x.valor, 0));
    const atr = l.filter((x) => x.venc && x.venc < h), hoje = l.filter((x) => x.venc === h), prox = l.filter((x) => x.venc > h && x.venc <= sem);
    return { atr, hoje, prox, sAtr: soma(atr), sHoje: soma(hoje), sProx: soma(prox), total: soma(l) };
  }
  function vPagar() {
    const l = contasAPagar(); const g = grupos(l); const h = hojeS();
    return `<div class="row-btns"><button class="btn ghost sm" data-go="inicio">‹ Início</button></div>
      <section class="hero"><div class="saldo"><span class="lbl">Total a pagar</span><span class="v num">${BRL(g.total)}</span></div>
        <div class="k"><span class="lbl">Atrasadas</span><span class="v num out">${BRL(g.sAtr)}</span></div><div class="k"><span class="lbl">Vencem hoje</span><span class="v num">${BRL(g.sHoje)}</span></div><div class="k res"><span class="lbl">Próximos 7 dias</span><span class="v num">${BRL(g.sProx)}</span></div></section>
      <section class="card"><h3 style="font-size:16px">Por vencimento</h3>${l.length ? `<div class="list">${l.map((x) => `<div class="item" style="cursor:default"><span class="ico s">${x.venc && x.venc < h ? '!' : '$'}</span>
        <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(x.fornecedor)}</span><span class="s">${x.venc ? (x.venc === h ? 'vence hoje' : (x.venc < h ? 'venceu ' : 'vence ') + fmtD(x.venc)) : 'sem vencimento'}${x.numero ? ' · nota ' + esc(x.numero) : ''}${x.parcela ? ' · parcela' : ''}</span></span>
        <span class="r"><b class="num">${BRL(x.valor)}</b>${x.aprovacao === 'pendente' ? '<span class="tag warn">esperando aprovação</span>' : ''}${window.pixBotoes ? window.pixBotoes(x.fornecedor, x.cnpj, x.valor, 'NF' + (x.numero || '')) : ''}</span></div>`).join('')}</div>` : '<div class="empty">Nenhuma conta em aberto lançada pelo app.</div>'}
        <p class="muted" style="margin:0;font-size:13px">Conta paga = entrou num relatório de pagamento ligado à nota, ou foi marcada "já foi paga". As compras antigas das planilhas não entram aqui.</p></section>`;
  }

  /* ===== Preços dos produtos ===== */
  function historicoPrecos() {
    const m = new Map();
    for (const c of allCompras()) for (const i of c.itens || []) {
      const q = Number(i.quant) || 0, t = Number(i.total) || 0;
      const vu = i.vUnit != null && i.vUnit !== '' ? Number(i.vUnit) : q ? t / q : 0;
      if (!i.produto || !vu || !c.data) continue;
      const k = norm(i.produto); if (!m.has(k)) m.set(k, { nome: i.produto, compras: [] });
      m.get(k).compras.push({ data: c.data, fornecedor: c.fornecedor, vu: r2(vu) });
    }
    for (const v of m.values()) v.compras.sort((a, b) => a.data.localeCompare(b.data));
    return m;
  }
  function altas(m) {
    const lim = maisDias(hojeS(), -60), out = [];
    for (const v of m.values()) {
      const c = v.compras; if (c.length < 3) continue;
      const ult = c[c.length - 1]; if (ult.data < lim) continue;
      const ant = c.slice(Math.max(0, c.length - 6), c.length - 1); const media = ant.reduce((s, x) => s + x.vu, 0) / ant.length;
      const alta = media ? (ult.vu - media) / media : 0;
      if (alta >= 0.1) out.push({ nome: v.nome, ult, media: r2(media), alta });
    }
    return out.sort((a, b) => b.alta - a.alta);
  }
  function vPrecos() {
    const m = historicoPrecos(); const a = altas(m); const q = norm(S.precoQ);
    const achados = q.length >= 2 ? [...m.values()].filter((v) => norm(v.nome).includes(q)).slice(0, 12) : [];
    const pct = (x) => (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + '%';
    return `<div class="row-btns"><button class="btn ghost sm" data-go="inicio">‹ Início</button></div>
      <section class="card"><h2 style="font-size:20px">Preços dos produtos</h2><div class="field"><label for="pq">Buscar produto</label><input class="inp" id="pq" data-precoq="1" value="${esc(S.precoQ)}" placeholder="Ex.: arroz, frango, óleo"></div></section>
      ${achados.map((v) => { const ult90 = v.compras.filter((x) => x.data >= maisDias(hojeS(), -90)); const barato = ult90.slice().sort((x, y) => x.vu - y.vu)[0];
        return `<section class="card"><h3 style="font-size:16px">${esc(v.nome)}</h3>${barato ? `<p class="muted" style="margin:0">Mais barato nos últimos 90 dias: <b>${esc(barato.fornecedor)}</b> a ${BRL(barato.vu)}</p>` : ''}
          <div class="tblwrap" style="margin:0"><table class="t"><tr><th>Data</th><th>Fornecedor</th><th style="text-align:right">Preço unitário</th></tr>${v.compras.slice(-15).reverse().map((x) => `<tr><td>${fmtD(x.data)}</td><td>${esc(x.fornecedor)}</td><td class="n">${BRL(x.vu)}</td></tr>`).join('')}</table></div></section>`; }).join('')}
      <section class="card"><h3 style="font-size:16px">Subiram de preço (${a.length})</h3>${a.length ? `<div class="list">${a.slice(0, 30).map((x) => `<div class="item" style="cursor:default"><span class="ico s">↑</span>
        <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(x.nome)}</span><span class="s">${esc(x.ult.fornecedor)} · ${fmtD(x.ult.data)} · média antes ${BRL(x.media)}</span></span>
        <span class="r"><b class="num">${BRL(x.ult.vu)}</b><span class="tag warn">+${pct(x.alta)}</span></span></div>`).join('')}</div>` : '<div class="empty">Nenhuma alta de 10% ou mais nos últimos 60 dias.</div>'}</section>`;
  }

  /* ===== Lucro por cliente (mesma conta da tela de Relatórios) ===== */
  function prejuizos() {
    const meses = Object.keys(S.cfg.refeicoes || {}).sort().reverse();
    for (const ym of meses) {
      const ref = S.cfg.refeicoes[ym] || {}; const totRef = Object.values(ref).reduce((a, b) => a + (+b || 0), 0); if (!totRef) continue;
      const alim = r2(Object.values(catTotals(comprasMes(ym))).reduce((a, b) => a + b, 0)); const custo = (alim + Number(S.cfg.outrosCustos[ym] || 0)) / totRef;
      const ruins = S.cfg.unidades.filter((u) => u !== 'GERAL' && +(ref[u] || 0) > 0 && +(S.cfg.precos[u] || 0) > 0 && +S.cfg.precos[u] < custo);
      return { ym, custo, ruins };
    }
    return null;
  }

  /* ===== Extrato do banco (OFX) ===== */
  function lerOFX(t) {
    const val = (b, tag) => { const m = b.match(new RegExp('<' + tag + '>([^<\\r\\n]*)', 'i')); return m ? m[1].trim() : ''; };
    return t.split(/<STMTTRN>/i).slice(1).map((b) => {
      const d = val(b, 'DTPOSTED'), v = Number(val(b, 'TRNAMT').replace(',', '.'));
      return { id: val(b, 'FITID') || d + v, data: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, valor: r2(Math.abs(v)), tipo: v < 0 ? 'saida' : 'entrada', desc: (val(b, 'MEMO') || val(b, 'NAME')).slice(0, 120) };
    }).filter((x) => x.valor && /^\d{4}-\d{2}-\d{2}$/.test(x.data));
  }
  function conciliar(lin) {
    const usadas = new Set();
    return lin.map((l) => {
      if (S.notas.some((n) => n.fitid === l.id)) return { ...l, ja: 'lançada pelo extrato' };
      const lim = [maisDias(l.data, -5), maisDias(l.data, 5)];
      const n = S.notas.find((n) => !usadas.has(n.id) && n.tipo === l.tipo && Math.abs((Number(n.valor) || 0) - l.valor) < 0.02 && n.data >= lim[0] && n.data <= lim[1]);
      if (n) { usadas.add(n.id); return { ...l, ja: 'confere com ' + (n.contraparte || 'lançamento') }; }
      return l;
    });
  }
  function vExtrato() {
    const l = S.ofx ? conciliar(S.ofx) : null; const falta = l ? l.filter((x) => !x.ja) : [];
    return `<div class="row-btns"><button class="btn ghost sm" data-go="inicio">‹ Início</button></div>
      <section class="drop"><h2>Extrato do banco</h2><p>Baixe o extrato no aplicativo do banco no formato <b>OFX</b> e escolha o arquivo. O app mostra o que já está lançado e o que falta lançar.</p>
        <label class="btn" style="cursor:pointer">Escolher extrato (.ofx)<input type="file" accept=".ofx,.OFX" hidden data-ofx="1"></label></section>
      ${l ? `<section class="card"><h3 style="font-size:16px">${l.length} movimentos · ${falta.length} sem lançamento</h3>
        ${falta.length ? `<button class="btn" data-ofxtodos="1">${falta.length === 1 ? 'Lançar o que falta' : `Lançar os ${falta.length} que faltam`}</button>` : ''}
        <div class="list">${l.map((x) => `<div class="item" style="cursor:default"><span class="ico ${x.tipo === 'entrada' ? 'e' : 's'}">${x.tipo === 'entrada' ? '+' : '−'}</span>
          <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(x.desc || 'Sem descrição')}</span><span class="s">${fmtD(x.data)}${x.ja ? ' · ' + esc(x.ja) : ''}</span></span>
          <span class="r"><b class="num ${x.tipo === 'entrada' ? 'in' : 'out'}">${BRL(x.valor)}</b>${x.ja ? '<span class="tag ok">ok</span>' : `<button class="btn ghost sm" data-ofxlanca="${esc(x.id)}">Lançar</button>`}</span></div>`).join('')}</div></section>` : ''}`;
  }
  async function lancarOFX(x) {
    await db.collection('notas').doc('x' + rid()).set(clean({ tipo: x.tipo, data: x.data, valor: x.valor, contraparte: x.desc || 'Extrato do banco', descricao: 'extrato: ' + x.desc, categoria: '', fonte: '', numero: '', status: 'conferir', origem: 'extrato', fitid: x.id, semana: semanaDe(x.data), criadoPor: S.me, criadoEm: nowISO() }));
  }

  /* ===== Início: avisos e atalhos ===== */
  const inicio0 = VIEWS.inicio;
  VIEWS.inicio = () => {
    const blocos = [];
    if (can('ler')) {
      const ap = paraAprovar(), ag = aguardando(), probs = ap.filter((c) => c.status === 'divergencia').length;
      if (ap.length) blocos.push(`<button class="banner aviso" data-go="conferir"><b>${ap.length === 1 ? '1 nota conferida espera' : ap.length + ' notas conferidas esperam'} sua aprovação${probs ? ` (${probs} com problema)` : ''}.</b> Toque para ver.</button>`);
      else if (ag.length) blocos.push(`<button class="banner aviso" data-go="conferir">${ag.length === 1 ? '1 nota espera' : ag.length + ' notas esperam'} a conferência do material.</button>`);
    }
    if (can('verValores')) {
      const g = grupos(contasAPagar());
      if (g.atr.length || g.hoje.length || g.prox.length) blocos.push(`<button class="banner aviso" data-go="pagar">${g.atr.length ? `<b class="out">Atrasadas: ${BRL(g.sAtr)}</b> · ` : ''}Vencem hoje: ${BRL(g.sHoje)} · Próximos 7 dias: ${BRL(g.sProx)}</button>`);
      const pr = prejuizos();
      if (pr && pr.ruins.length) blocos.push(`<button class="banner aviso" data-go="rel"><b class="out">Prejuízo por refeição em ${mesNome(+pr.ym.slice(5))}:</b> ${pr.ruins.map(esc).join(', ')} (custo de ${BRL(pr.custo)} por refeição).</button>`);
      const a = altas(historicoPrecos());
      if (a.length) blocos.push(`<button class="banner aviso" data-go="precos">${a.length === 1 ? '1 produto subiu' : a.length + ' produtos subiram'} 10% ou mais: ${a.slice(0, 3).map((x) => esc(x.nome)).join(', ')}${a.length > 3 ? '…' : ''}</button>`);
    }
    const atalhos = [];
    if (can('ler')) atalhos.push(['conferir', 'Aprovar notas'], ['extrato', 'Extrato do banco']);
    if (can('verValores')) atalhos.push(['pagar', 'Contas a pagar'], ['precos', 'Preços'], ['contatos', 'Fornecedores e Pix']);
    const html = inicio0();
    const extra = blocos.join('') + (atalhos.length ? `<div class="atalhos">${atalhos.map(([v, t]) => `<button class="btn ghost" data-go="${v}">${t}</button>`).join('')}</div>` : '');
    const i = html.indexOf('</section>');
    return i < 0 ? extra + html : html.slice(0, i + 10) + extra + html.slice(i + 10);
  };
  Object.assign(VIEWS, { conferir: vConferir, pagar: vPagar, precos: vPrecos, extrato: vExtrato });
  window.contasAPagar = contasAPagar;

  /* ===== Eventos ===== */
  const resp = (k) => { const [id, i] = k.split('|'); return [id, S.confResp[id] && S.confResp[id][+i]]; };
  document.addEventListener('input', (e) => {
    const d = e.target.dataset;
    if (d.crec) { const [, r] = resp(d.crec); if (r) { const v = e.target.value.trim(); r.recebido = v === '' ? null : Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v) || 0; } }
    if (d.cobs) { const [, r] = resp(d.cobs); if (r) r.obs = e.target.value; }
    if (d.precoq) { S.precoQ = e.target.value; clearTimeout(window.__pq); window.__pq = setTimeout(render, 250); }
  });
  document.addEventListener('change', async (e) => {
    if (!e.target.dataset.ofx || !e.target.files.length) return;
    try { const f = e.target.files[0]; let t = await f.text(); if (/charset[:=]?\s*1252|ENCODING:\s*USASCII/i.test(t)) t = new TextDecoder('windows-1252').decode(await f.arrayBuffer()); S.ofx = lerOFX(t); if (!S.ofx.length) toast('Não achei movimentos neste arquivo. Confira se é OFX.'); }
    catch (_) { toast('Não foi possível ler o extrato.'); }
    render();
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    try {
      if (d.cok || d.cprob) { const [, r] = resp(d.cok || d.cprob); if (r) { r.ok = !!d.cok; if (r.ok) { r.recebido = null; r.obs = ''; } } return render(); }
      if (d.cconf) {
        const cf = S.confs.find((x) => x.id === d.cconf); const r = S.confResp[d.cconf]; if (!cf || !r) return;
        b.disabled = true;
        const { data, error } = await nuvem.sb.rpc('confirmar_conferencia', { p_id: cf.id, p_respostas: r, p_obs: null });
        if (error) { b.disabled = false; return toast(error.code === '22023' ? error.message : 'Não foi possível confirmar agora. Tente de novo.'); }
        delete S.confResp[cf.id]; toast(data === 'divergencia' ? 'Conferência enviada com problema. O administrador vai ver.' : 'Conferência enviada. Obrigado!');
        return nuvem.atualizarTudo();
      }
      if (d.caprova || d.csem) {
        const id = d.caprova || d.csem; const cf = S.confs.find((x) => x.id === id); if (!cf) return;
        if (d.csem && !confirm('Aprovar esta nota sem a conferência do material?')) return;
        b.disabled = true;
        const { error } = await nuvem.sb.rpc('decidir_conferencia', { p_id: id, p_decisao: d.csem ? 'aprovar_sem_conferir' : 'aprovar', p_motivo: null });
        if (error) { b.disabled = false; toast(error.code === '22023' ? error.message : 'Não foi possível aprovar agora. Tente de novo.'); return nuvem.atualizarTudo(); }
        nuvem.atualizarTudo();
        return toast('Nota aprovada. Ela entra nas contas a pagar.');
      }
      if (d.cvoltar) {
        const cf = S.confs.find((x) => x.id === d.cvoltar); if (!cf) return;
        if (!confirm(`Voltar a nota ${cf.numero || ''} de ${cf.fornecedor || 'fornecedor'} para a conferência? O que foi marcado${cf.aprovacao && cf.aprovacao !== 'pendente' ? ' e a decisão do administrador' : ''} será apagado.`)) return;
        b.disabled = true;
        const { error } = await nuvem.sb.rpc('voltar_conferencia', { p_id: cf.id });
        if (error) { b.disabled = false; return toast(error.code === '22023' ? error.message : 'Não foi possível voltar agora. Tente de novo.'); }
        delete S.confResp[cf.id]; toast('A nota voltou para a conferência.');
        return nuvem.atualizarTudo();
      }
      if (d.crecusa) {
        const cf = S.confs.find((x) => x.id === d.crecusa); if (!cf) return;
        const motivo = prompt('Por que recusar? (ex.: material errado, devolver)'); if (motivo === null) return;
        b.disabled = true;
        const { error } = await nuvem.sb.rpc('decidir_conferencia', { p_id: cf.id, p_decisao: 'recusar', p_motivo: motivo.trim().slice(0, 300) });
        if (error) { b.disabled = false; toast(error.code === '22023' ? error.message : 'Não foi possível recusar agora. Tente de novo.'); return nuvem.atualizarTudo(); }
        nuvem.atualizarTudo();
        return toast('Nota recusada. Ela não entra nas contas a pagar.');
      }
      if (d.ofxlanca) { const x = S.ofx.find((y) => y.id === d.ofxlanca); if (x) { b.disabled = true; await lancarOFX(x); toast('Lançado. Confira a categoria em Buscar.'); } return; }
      if (d.ofxtodos) { const f = conciliar(S.ofx).filter((x) => !x.ja); if (!confirm(`Lançar ${f.length} movimentos do extrato?`)) return; b.disabled = true; for (const x of f) await lancarOFX(x); return toast(`${f.length} lançados. Eles ficam marcados "para conferir".`); }
    } catch (_) { b.disabled = false; toast('Não foi possível concluir agora. Tente de novo.'); }
  });
})();
