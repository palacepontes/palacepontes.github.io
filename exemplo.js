// Página de EXEMPLO: dados inventados na memória, sem login e sem banco. Nada aqui é real nem é gravado.
(() => {
  const papel = new URLSearchParams(location.search).get('papel') === 'envio' ? 'envio' : 'admin';
  const agora = new Date(), mes = agora.toISOString().slice(0, 7), hoje = agora.toISOString();
  const d = (dia) => `${mes}-${String(dia).padStart(2, '0')}`;
  const nota = (id, tipo, dia, valor, contraparte, extra = {}) => [id, { tipo, data: d(dia), valor, contraparte, categoria: '', fonte: tipo === 'entrada' ? contraparte : '', descricao: '', status: 'ok', criadoPor: 'u2', criadoEm: hoje, semana: Math.ceil(dia / 7), ...extra }];
  const dados = {
    config: { equipe: { membros: { u1: { nome: papel === 'envio' ? 'Maria (exemplo)' : 'Junior (exemplo)', papel, perms: {} }, u2: { nome: 'Maria (exemplo)', papel: 'envio', perms: {} } } } },
    notas: Object.fromEntries([
      nota('n1', 'entrada', 1, 45200, 'MICROSAL 1'), nota('n2', 'entrada', 1, 31850, 'ALLTAPE 1'), nota('n3', 'entrada', 15, 18900, 'IMSC'),
      nota('n4', 'saida', 2, 41975.57, 'Relatório de pagamento', { descricao: 'pgto' }), nota('n5', 'saida', 3, 3240, 'CEASA', { descricao: 'ceasa' }),
      nota('n6', 'saida', 9, 286.02, 'TRÊS IRMÃOS', { numero: '53479', status: 'conferir' }),
    ]),
    compras: {
      c1: { fornecedor: 'PAVAN ALIMENTOS', numero: '138945', data: d(3), valor: 4308, unidade: 'IMSC', vencimento: d(4), aprovacao: 'pendente', conferencia: 'divergencia', itens: [{ produto: 'Arroz 5 kg', categoria: 'Mercearia', quant: 40, vUnit: 27.5, total: 1100 }, { produto: 'Feijão 1 kg', categoria: 'Mercearia', quant: 120, vUnit: 8.9, total: 1068 }], criadoEm: hoje },
    },
    envios: {
      e1: { arquivo: { id: 'ex1', nome: 'nota-ceasa.jpg' }, tipo: 'compra', obs: 'unidade IMSC', valor: 286.02, status: 'novo', criadoPor: 'u2', criadoEm: hoje },
      e2: { arquivo: { id: 'ex2', nome: 'relatorio-pagamento.pdf' }, tipo: papel === 'envio' ? 'pagamento' : 'pagamento', obs: '', valor: 41975.57, status: papel === 'envio' ? 'rascunho' : 'novo', criadoPor: papel === 'envio' ? 'u1' : 'u2', criadoEm: hoje },
    },
    agenda: (() => { const h = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), m = (n) => { const x = new Date(h + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
      return { a1: { titulo: 'Reunião com a MICROSAL', data: h, hora: '10:00', local: 'Escritório', obs: 'levar planilha de preços', repetir: '', feito: false },
        a2: { titulo: 'Entrega da CEASA na cozinha IMSC', data: h, hora: '07:00', local: '', obs: '', repetir: 'semanal', feitos: [] },
        a3: { titulo: 'Renovar contrato da ALLTAPE', data: m(3), hora: '', local: '', obs: '', repetir: '', feito: false },
        a4: { titulo: 'Pagar aluguel', data: m(-1), hora: '', local: '', obs: '', repetir: '', feito: false } }; })(),
    conferencias: {
      'cf-c1': { compraId: 'c1', fornecedor: 'PAVAN ALIMENTOS', numero: '138945', data: d(3), unidade: 'IMSC', itens: [{ produto: 'Arroz 5 kg', quant: 40 }, { produto: 'Feijão 1 kg', quant: 120 }], status: papel === 'envio' ? 'aguardando' : 'divergencia', aprovacao: 'pendente',
        respostas: [{ ok: true }, { ok: false, recebido: 100, obs: 'faltaram 20 pacotes' }], conferidoPor: 'u2', conferidoEm: hoje },
      'cf-c2': { compraId: 'c2', fornecedor: 'COMPRE FÁCIL', numero: '77120', data: d(9), unidade: 'MICROSAL', itens: [{ produto: 'Óleo de soja 900 ml', quant: 60 }, { produto: 'Açúcar 5 kg', quant: 10 }], status: 'aguardando', aprovacao: 'pendente' },
    },
    pagamentos: {}, ponto: {}, pedidos: {},
  };
  const ouv = [];
  const rodar = (o) => o.doc
    ? o.ok({ id: o.id, exists: !!(dados[o.col] || {})[o.id], data: () => (dados[o.col] || {})[o.id] })
    : o.ok({ docs: Object.entries(dados[o.col] || {}).map(([id, x]) => ({ id, data: () => x })), metadata: { fromCache: false } });
  const mudou = (col) => ouv.filter((o) => o.col === col).forEach(rodar);
  const ref = (col, id) => ({
    id,
    async set(x) { (dados[col] = dados[col] || {})[id] = x; mudou(col); },
    async update(x) { Object.assign(dados[col][id], x); mudou(col); },
    async delete() { delete dados[col][id]; mudou(col); },
    onSnapshot(ok) { const o = { doc: 1, col, id, ok }; ouv.push(o); setTimeout(() => rodar(o)); return () => {}; },
  });
  const db = { collection: (c) => ({ doc: (i) => ref(c, i), onSnapshot(ok) { const o = { col: c, ok }; ouv.push(o); setTimeout(() => rodar(o)); return () => {}; } }), doc: (p) => { const [c, i] = p.split('/'); return ref(c, i); } };
  const servicos = {
    db,
    assets: { async upload(b) { return { id: 'ex' + Math.random().toString(36).slice(2), sizeBytes: b.size }; }, async delete() {} },
    downloads: { async save() { alert('No exemplo nada é baixado.'); } },
    sample: null,
    user: { async id() { return 'u1'; }, async isOwner() { return false; }, async can() { return true; }, async me() { return { name: dados.config.equipe.membros.u1.nome }; }, async profiles() { return {}; } },
  };
  window.claude = { async use(n) { return servicos[n] || null; } };
  window.nuvem = { sb: { rpc: async () => ({ data: true }) }, chamarFuncao: async () => ({ ok: false, erro: 'No exemplo ninguém é cadastrado de verdade.' }), atualizarTudo: async () => {} };
  const f0 = window.fetch.bind(window);
  window.fetch = (u, o) => (/historico\.json$/.test(String(u)) ? Promise.resolve(new Response('{}', { status: 404 })) : f0(u, o));
  addEventListener('DOMContentLoaded', () => {
    const t = document.querySelector('.top-in');
    const c = document.createElement('div');
    c.className = 'row-btns';
    c.innerHTML = `<a class="btn ghost sm" id="btnAtualizar" href="?papel=${papel === 'admin' ? 'envio' : 'admin'}">Ver como ${papel === 'admin' ? 'funcionária' : 'administrador'}</a><a class="btn ghost sm" id="btnSair" href="./">Sair do exemplo</a>`;
    t.appendChild(c);
    const aviso = document.createElement('div');
    aviso.className = 'banner';
    aviso.style.cssText = 'max-width:1040px;margin:12px auto 0;width:calc(100% - 32px)';
    aviso.innerHTML = '<b>Exemplo:</b> dados inventados. Nada aqui é real nem é gravado.';
    document.querySelector('header').after(aviso);
  });
})();
