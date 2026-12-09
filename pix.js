// Cadastro de fornecedores e clientes com chave Pix e o "Pix copia e cola" da conta a pagar.
(() => {
  S.contatos = S.contatos || []; S.contatoEd = null; S.contatoQ = '';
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

  async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); toast('Pix copiado. Cole no app do banco (Pix copia e cola).'); }
    catch (_) { prompt('Copie o Pix abaixo:', texto); }
  }

  function form(c) {
    const tipo = c.tipoChave || 'cnpj';
    return `<section class="card"><h3 style="font-size:16px">${c.id ? 'Corrigir cadastro' : 'Novo fornecedor ou cliente'}</h3>
      <div class="grid3"><div class="field"><label for="ct-nome">Nome da empresa ou pessoa</label><input class="inp" id="ct-nome" data-ct="nome" value="${esc(c.nome || '')}" maxlength="120"></div>
        <div class="field"><label for="ct-doc">CNPJ ou CPF</label><input class="inp" id="ct-doc" data-ct="documento" inputmode="numeric" value="${esc(c.documento || '')}" maxlength="20"></div>
        <div class="field"><label for="ct-cid">Cidade</label><input class="inp" id="ct-cid" data-ct="cidade" value="${esc(c.cidade || '')}" maxlength="40"></div></div>
      <div class="grid3"><div class="field"><label for="ct-tipo">Tipo da chave Pix</label><select class="inp" id="ct-tipo" data-ct="tipoChave">${TIPOS.map(([k, l]) => `<option value="${k}" ${k === tipo ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label for="ct-chave">Chave Pix</label><input class="inp" id="ct-chave" data-ct="chave" value="${esc(c.chave || '')}" maxlength="80"></div>
        <div class="field"><label for="ct-tp">É</label><select class="inp" id="ct-tp" data-ct="tipo">${[['fornecedor', 'Fornecedor (a empresa paga)'], ['cliente', 'Cliente']].map(([k, l]) => `<option value="${k}" ${k === (c.tipo || 'fornecedor') ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
      <div class="row-btns"><button class="btn" data-ctsalvar="1">Salvar</button><button class="btn ghost" data-ctcancelar="1">Cancelar</button></div></section>`;
  }

  function vContatos() {
    const q = norm(S.contatoQ);
    const lista = S.contatos.filter((c) => !q || norm([c.nome, c.documento, c.chave].join(' ')).includes(q)).sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
    const podeCorrigir = (c) => can('ler') || c.criadoPor === S.me;
    return `<div class="row-btns"><button class="btn ghost sm" data-go="${can('ler') ? 'inicio' : 'envio'}">‹ Voltar</button></div>
      <section class="card"><h2 style="font-size:20px;margin:0 0 4px">Fornecedores e clientes com Pix</h2>
        <p class="muted" style="margin:0">Cadastre a chave Pix de quem a empresa paga. Na conta a pagar, o administrativo toca em <b>Copiar Pix</b> e cola no app do banco, já com o valor.</p>
        ${S.contatoEd ? '' : '<div class="row-btns" style="margin-top:10px"><button class="btn" data-contatonovo="">Cadastrar novo</button></div>'}</section>
      ${S.contatoEd ? form(S.contatoEd) : ''}
      <div class="searchbar"><input class="inp" type="search" placeholder="Buscar nome, CNPJ ou chave" aria-label="Buscar cadastro" data-ctbusca="1" value="${esc(S.contatoQ)}"></div>
      <section class="card">${lista.length ? `<div class="list">${lista.map((c) => `<div class="item" style="cursor:default"><span class="ico e">$</span>
        <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${esc(c.nome)}</span><span class="s">${c.tipo === 'cliente' ? 'Cliente' : 'Fornecedor'}${c.documento ? ' · ' + esc(c.documento) : ''} · Pix (${esc((TIPOS.find((t) => t[0] === c.tipoChave) || TIPOS[0])[1])}): ${esc(c.chave)}</span></span>
        <span class="r row-btns"><button class="btn ghost sm" data-copiar="${esc(chaveFormatada(c.tipoChave, c.chave))}">Copiar chave</button>${podeCorrigir(c) ? `<button class="btn ghost sm" data-cted="${esc(c.id)}">Corrigir</button>` : ''}${can('excluir') ? `<button class="btn ghost sm" data-ctdel="${esc(c.id)}">Apagar</button>` : ''}</span></div>`).join('')}</div>` : '<div class="empty">Nenhum cadastro ainda.</div>'}</section>`;
  }
  VIEWS.contatos = vContatos;

  const ler = () => { const o = { ...S.contatoEd }; document.querySelectorAll('[data-ct]').forEach((el) => { o[el.dataset.ct] = el.value.trim(); }); return o; };
  document.addEventListener('input', (e) => { if (e.target.dataset.ctbusca) { S.contatoQ = e.target.value; clearTimeout(window.__ctq); window.__ctq = setTimeout(render, 250); } });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.copiar != null) return copiar(d.copiar);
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
      const dados = clean({ nome: o.nome.toUpperCase().slice(0, 120), documento: doc, cidade: o.cidade.toUpperCase().slice(0, 40), tipoChave: o.tipoChave, chave: o.chave.slice(0, 80), tipo: o.tipo || 'fornecedor', atualizadoEm: nowISO() });
      try {
        if (o.id) await db.collection('contatos').doc(o.id).update(dados);
        else await db.collection('contatos').doc('ct' + rid()).set({ ...dados, criadoPor: S.me, criadoEm: nowISO() });
        S.contatoEd = null; toast('Cadastro salvo.'); render();
      } catch (_) { b.disabled = false; toast('Não foi possível salvar agora. Tente de novo.'); }
    }
  });
  window.pixTeste = { pixCopiaECola, crc16, chaveFormatada, chaveValida };
})();
