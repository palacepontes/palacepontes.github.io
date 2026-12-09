// Cadastro de fornecedores e clientes com chave Pix e o "Pix copia e cola" da conta a pagar.
(() => {
  S.contatos = S.contatos || []; S.contatoEd = null; S.contatoQ = ''; S.ctF = { grupo: '', tipo: '' }; S.ctNotas = null;
  const TIPOS = [['cnpj', 'CNPJ'], ['cpf', 'CPF'], ['telefone', 'Celular'], ['email', 'E-mail'], ['aleatoria', 'Chave aleatória']];

  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .\-]/g, ' ').replace(/\s+/g, ' ').trim();
  function chaveFormatada(tipo, chave) {
    const c = String(chave || '').trim();
    if (tipo === 'cnpj' || tipo === 'cpf') return dig(c);
    if (tipo === 'telefone') { const d = dig(c); return d.startsWith('55') && d.length >= 12 ? '+' + d : '+55' + d; }
    if (tipo === 'email') return c.toLowerCase();
    return c.toLowerCase();
  }
  function chaveValida(tipo, chave) {
    const c = chaveFormatada(tipo, chave);
    if (tipo === 'cnpj') return c.length === 14;
    if (tipo === 'cpf') return c.length === 11;
    if (tipo === 'telefone') return /^\+55\d{10,11}$/.test(c);
    if (tipo === 'email') return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c) && c.length <= 77;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(c);
  }

  // BR Code do Pix (padrão do Banco Central): campos ID + tamanho + valor, fechado pelo CRC16-CCITT.
  const campo = (id, v) => id + String(v.length).padStart(2, '0') + v;
  function crc16(s) {
    let crc = 0xffff;
    for (let i = 0; i < s.length; i++) {
      crc ^= s.charCodeAt(i) << 8;
      for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }
  function pixCopiaECola({ chave, nome, cidade, valor, txid }) {
    const conta = campo('00', 'br.gov.bcb.pix') + campo('01', chave);
    const v = Number(valor) > 0 ? campo('54', Number(valor).toFixed(2)) : '';
    const corpo = campo('00', '01') + campo('26', conta) + campo('52', '0000') + campo('53', '986') + v + campo('58', 'BR')
      + campo('59', semAcento(nome).slice(0, 25) || 'RECEBEDOR') + campo('60', semAcento(cidade).slice(0, 15) || 'BRASIL')
      + campo('62', campo('05', (semAcento(txid).replace(/[^A-Za-z0-9]/g, '').slice(0, 25)) || '***')) + '6304';
    return corpo + crc16(corpo);
  }

  // Acha o cadastro pelo CNPJ/CPF da nota; sem documento, pelo nome.
  function contatoDe(nome, doc) {
    const d = dig(doc || '');
    return (d && S.contatos.find((c) => dig(c.documento) === d)) || (nome && S.contatos.find((c) => norm(c.nome) === norm(nome))) || null;
  }
  window.pixDaConta = (fornecedor, cnpj, valor, ref) => {
    const c = contatoDe(fornecedor, cnpj);
    if (!c || !c.chave) return null;
    return { contato: c, codigo: pixCopiaECola({ chave: chaveFormatada(c.tipoChave, c.chave), nome: c.nome, cidade: c.cidade, valor, txid: ref }) };
  };
  window.pixBotoes = (fornecedor, cnpj, valor, ref) => {
    const p = window.pixDaConta(fornecedor, cnpj, valor, ref);
    if (!p) return `<button class="btn ghost sm" data-contatonovo="${esc(fornecedor || '')}" data-contatodoc="${esc(dig(cnpj || ''))}">Cadastrar Pix</button>`;
    return `<button class="btn sm" data-copiar="${esc(p.codigo)}" title="Pix copia e cola com o valor">Copiar Pix</button>`;
  };
  window.pixCopiaECola = pixCopiaECola;
  window.grupoDe = (nome, doc) => { const c = contatoDe(nome, doc); return c ? c.grupo || '' : ''; };
  const grupos = () => [...new Set(S.contatos.map((c) => c.grupo).filter(Boolean))].sort();
  // Lista de nomes cadastrados para o campo "emissor" (escolher em vez de digitar).
  window.ctDatalist = () => `<datalist id="ctlista">${S.contatos.map((c) => `<option value="${esc(c.nome)}"></option>`).join('')}</datalist>`;
  const notasDe = (c) => { const d = dig(c.documento); return allCompras().filter((x) => (d && dig(x.cnpj) === d) || norm(x.fornecedor) === norm(c.nome)).sort((a, b) => (b.data || '').localeCompare(a.data || '')); };

  async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); toast('Pix copiado. Cole no app do banco (Pix copia e cola).'); }
    catch (_) { prompt('Copie o Pix abaixo:', texto); }
  }

  function form(c) {
    const tipo = c.tipoChave || 'cnpj';
    return `<section class="card"><h3 style="font-size:16px">${c.id ? 'Corrigir cadastro' : 'Novo fornecedor ou cliente'}</h3>
      <div class="grid3"><div class="field"><label for="ct-nome">Nome da empresa ou pessoa</label><input class="inp" id="ct-nome" data-ct="nome" value="${esc(c.nome || '')}" maxlength="120"></div>
        <div class="field"><label for="ct-doc">CNPJ ou CPF</label><input class="inp" id="ct-doc" data-ct="documento" inputmode="numeric" value="${esc(c.documento || '')}" maxlength="20"></div>
        <div class="field"><label for="ct-gr">Grupo (ex.: CEASA, BEBIDAS)</label><input class="inp" id="ct-gr" data-ct="grupo" list="ctgrupos" value="${esc(c.grupo || '')}" maxlength="40"><datalist id="ctgrupos">${grupos().map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist></div>
        <div class="field"><label for="ct-cid">Cidade</label><input class="inp" id="ct-cid" data-ct="cidade" value="${esc(c.cidade || '')}" maxlength="40"></div></div>
      <div class="grid3"><div class="field"><label for="ct-tipo">Tipo da chave Pix</label><select class="inp" id="ct-tipo" data-ct="tipoChave">${TIPOS.map(([k, l]) => `<option value="${k}" ${k === tipo ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="ct-chave">Chave Pix</label><input class="inp" id="ct-chave" data-ct="chave" value="${esc(c.chave || '')}" maxlength="80"></div>
        <div class="field"><label for="ct-tp">É</label><select class="inp" id="ct-tp" data-ct="tipo">${[['fornecedor', 'Fornecedor (a empresa paga)'], ['cliente', 'Cliente']].map(([k, l]) => `<option value="${k}" ${k === (c.tipo || 'fornecedor') ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div class="row-btns"><button class="btn" data-ctsalvar="1">Salvar</button><button class="btn ghost" data-ctcancelar="1">Cancelar</button></div></section>`;
  }

  function vNotasContato(c) {
    const ns = notasDe(c), abertas = ns.filter((x) => !x.hist && compraStatus(x).k !== 'pago' && x.aprovacao !== 'recusada');
    const tot = ns.reduce((p, x) => p + (Number(x.valor) || 0), 0), ab = abertas.reduce((p, x) => p + (Number(x.valor) || 0) - paidOf(x.id), 0);
    return `<div class="row-btns"><button class="btn ghost sm" data-ctnotas="">‹ Fornecedores</button></div>
      <section class="card"><h2 style="font-size:20px;margin:0">${esc(c.nome)}</h2><p class="muted" style="margin:4px 0 0">${c.grupo ? esc(c.grupo) + ' · ' : ''}${ns.length} ${ns.length === 1 ? 'nota' : 'notas'} · total ${BRL(tot)} · em aberto ${BRL(ab)}</p>
        <div class="row-btns" style="margin-top:8px"><button class="btn ghost sm" data-copiar="${esc(chaveFormatada(c.tipoChave, c.chave))}">Copiar chave Pix</button></div></section>
      <section class="card">${ns.length ? `<div class="list">${ns.map((x) => compraItemHTML(x)).join('')}</div>` : '<div class="empty">Nenhuma nota deste fornecedor ainda.</div>'}
        ${abertas.length ? `<h3 style="font-size:15px">Em aberto: copiar o Pix com o valor</h3><div class="list">${abertas.map((x) => `<div class="item" style="cursor:default"><span style="min-width:0;display:flex;flex-direction:column"><span class="t">${x.numero ? 'NF ' + esc(x.numero) : 'Sem nota fiscal'}</span><span class="s">${x.vencimento ? 'vence ' + fmtD(x.vencimento) : 'sem vencimento'}</span></span><span class="r row-btns"><b class="num">${BRL(x.valor - paidOf(x.id))}</b>${window.pixBotoes(x.fornecedor, x.cnpj, r2(x.valor - paidOf(x.id)), 'NF' + (x.numero || ''))}</span></div>`).join('')}</div>` : ''}</section>`;
  }

  function vContatos() {
    if (S.ctNotas && can('ler')) { const c = S.contatos.find((x) => x.id === S.ctNotas); if (c) return vNotasContato(c); }
    const q = norm(S.contatoQ), f = S.ctF;
    const lista = S.contatos.filter((c) => (!q || q.split(' ').every((w) => norm([c.nome, c.documento, c.chave, c.grupo, c.cidade].join(' ')).includes(w)))
      && (!f.grupo || c.grupo === f.grupo) && (!f.tipo || (c.tipo || 'fornecedor') === f.tipo)).sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
    const sel = (k, opts, rot) => `<select class="inp" aria-label="${rot}" data-ctf="${k}"><option value="">${rot}: todos</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${f[k] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const filtro = q || f.grupo || f.tipo;
    return `<div class="row-btns"><button class="btn ghost sm" data-go="${can('ler') ? 'inicio' : 'envio'}">‹ Voltar</button></div>
      <section class="card"><h2 style="font-size:20px;margin:0 0 4px">Fornecedores e clientes com Pix</h2>
        <p class="muted" style="margin:0">Cadastre a chave Pix de quem a empresa paga. Na conta a pagar, o administrativo toca em <b>Copiar Pix</b> e cola no app do banco, já com o valor.</p>
        ${S.contatoEd ? '' : '<div class="row-btns" style="margin-top:10px"><button class="btn" data-contatonovo="">Cadastrar novo</button></div>'}</section>
      ${S.contatoEd ? form(S.contatoEd) : ''}
      <div class="searchbar"><input class="inp" type="search" placeholder="Buscar nome, grupo (ex.: Ceasa), CNPJ ou chave" aria-label="Buscar cadastro" data-ctbusca="1" value="${esc(S.contatoQ)}"></div>
      <div class="row-btns">${sel('grupo', grupos().map((g) => [g, g]), 'Grupo')}${sel('tipo', [['fornecedor', 'Fornecedor'], ['cliente', 'Cliente']], 'Tipo')}${filtro ? '<button class="btn ghost sm" data-ctlimpar="1">Limpar</button>' : ''}</div>
      <section class="card"><p class="muted" style="margin:0 0 6px;font-size:13px">${lista.length} ${lista.length === 1 ? 'cadastro' : 'cadastros'}${f.grupo ? ' no grupo ' + esc(f.grupo) : ''}</p>${lista.length ? `<div class="list">${lista.map((c) => `<div class="item" style="cursor:default"><span class="ico e">$</span>
        <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(c.nome)}</span><span class="s">${c.tipo === 'cliente' ? 'Cliente' : 'Fornecedor'}${c.grupo ? ' · ' + esc(c.grupo) : ''}${c.documento ? ' · ' + esc(c.documento) : ''} · Pix (${esc((TIPOS.find((t) => t[0] === c.tipoChave) || TIPOS[0])[1])}): ${esc(c.chave)}</span></span>
        <span class="r row-btns"><button class="btn ghost sm" data-copiar="${esc(chaveFormatada(c.tipoChave, c.chave))}">Copiar chave</button>${can('ler') ? `<button class="btn ghost sm" data-ctnotas="${esc(c.id)}">Notas</button>` : ''}<button class="btn ghost sm" data-cted="${esc(c.id)}">Corrigir</button>${can('excluir') ? `<button class="btn ghost sm" data-ctdel="${esc(c.id)}">Apagar</button>` : ''}</span></div>`).join('')}</div>` : '<div class="empty">Nenhum cadastro com esse filtro.</div>'}</section>`;
  }
  VIEWS.contatos = vContatos;

  const ler = () => { const o = { ...S.contatoEd }; document.querySelectorAll('[data-ct]').forEach((el) => { o[el.dataset.ct] = el.value.trim(); }); return o; };
  document.addEventListener('change', (e) => { const k = e.target.dataset.ctf; if (k) { S.ctF[k] = e.target.value; render(); } });
  document.addEventListener('input', (e) => { if (e.target.dataset.ctbusca) { S.contatoQ = e.target.value; clearTimeout(window.__ctq); window.__ctq = setTimeout(render, 250); } });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.copiar != null) return copiar(d.copiar);
    if (d.ctnotas != null) { S.ctNotas = d.ctnotas || null; render(); return window.scrollTo(0, 0); }
    if (d.ctlimpar) { S.contatoQ = ''; S.ctF = { grupo: '', tipo: '' }; return render(); }
    if (d.semnota) { // equipe: pagamento sem nota fiscal entra no rascunho, sem arquivo
      try { await db.collection('envios').doc('e' + rid()).set(clean({ tipo: 'sem_nota', obs: '', valor: null, emissor: '', vencimento: '', status: 'rascunho', criadoPor: S.me, criadoEm: nowISO() })); toast('Preencha fornecedor, valor e vencimento no rascunho.'); render(); }
      catch (_) { toast('Não foi possível criar agora. Tente de novo.'); }
      return;
    }
    if (d.envdesc) {
      if (!confirm('Tirar da lista sem lançar? Use quando for página extra de uma nota já lançada ou enviado por engano.')) return;
      try { await db.collection('envios').doc(d.envdesc).update({ status: 'processado', descartado: true, processadoEm: nowISO(), processadoPor: S.me }); toast('Tirado da lista.'); }
      catch (_) { toast('Não foi possível agora. Tente de novo.'); }
      return;
    }
    if (d.semnotaadm) { const q = newQ(null, 'compra'); q.stage = 'pronto'; S.queue.push(q); S.qAtivo = q.key; render(); return window.scrollTo(0, 0); }
    if (d.contatonovo != null) { S.contatoEd = { nome: d.contatonovo || '', documento: d.contatodoc || '', tipoChave: (d.contatodoc || '').length === 14 ? 'cnpj' : 'cnpj', tipo: 'fornecedor' }; return go('contatos'); }
    if (d.ctcancelar) { S.contatoEd = null; return render(); }
    if (d.cted) { S.contatoEd = { ...S.contatos.find((c) => c.id === d.cted) }; render(); return window.scrollTo(0, 0); }
    if (d.ctdel) {
      const c = S.contatos.find((x) => x.id === d.ctdel); if (!c || !confirm(`Apagar o cadastro de ${c.nome}?`)) return;
      try { await db.collection('contatos').doc(c.id).delete(); toast('Cadastro apagado.'); } catch (_) { toast('Não foi possível apagar agora.'); }
      return;
    }
    if (d.ctsalvar) {
      const o = ler();
      if (!o.nome) return toast('Informe o nome.');
      if (!o.chave || !chaveValida(o.tipoChave, o.chave)) return toast('Chave Pix inválida para o tipo escolhido. Confira.');
      const doc = dig(o.documento);
      if (doc && doc.length !== 11 && doc.length !== 14) return toast('CNPJ ou CPF incompleto.');
      const igual = S.contatos.find((c) => c.id !== o.id && ((doc && dig(c.documento) === doc) || norm(c.nome) === norm(o.nome)));
      if (igual) return toast(`${igual.nome} já está cadastrado. Use Corrigir.`);
      b.disabled = true;
      const dados = clean({ nome: o.nome.toUpperCase().slice(0, 120), documento: doc, grupo: (o.grupo || '').toUpperCase().slice(0, 40), cidade: o.cidade.toUpperCase().slice(0, 40), tipoChave: o.tipoChave, chave: o.chave.slice(0, 80), tipo: o.tipo || 'fornecedor', atualizadoEm: nowISO() });
      try {
        if (o.id) await db.collection('contatos').doc(o.id).update(dados);
        else await db.collection('contatos').doc('ct' + rid()).set({ ...dados, criadoPor: S.me, criadoEm: nowISO() });
        S.contatoEd = null; toast('Cadastro salvo.'); render();
      } catch (_) { b.disabled = false; toast('Não foi possível salvar agora. Tente de novo.'); }
    }
  });
  window.pixTeste = { pixCopiaECola, crc16, chaveFormatada, chaveValida };
})();
