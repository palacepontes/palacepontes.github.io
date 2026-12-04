// Ponte entre o app (feito para o banco do Claude) e o Supabase: login, banco, arquivos, leitura das notas e downloads.
// O app continua chamando claude.use('db'|'assets'|'sample'|'downloads'|'user'); aqui cada um vira o equivalente no Supabase.
(() => {
  const CFG = window.CAIXA_CONFIG;
  const fetch0 = window.fetch.bind(window);
  const sb = supabase.createClient(CFG.url, CFG.chave, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: fetch0 } });
  const FUNCOES = CFG.url + '/functions/v1/';
  let uid = null, nomeMeu = '';
  let liberar;
  const pronto = new Promise((r) => (liberar = r));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const aviso = (m) => (typeof window.toast === 'function' ? window.toast(m) : alert(m));

  async function chamarFuncao(nome, corpo, opts = {}) {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch0(FUNCOES + nome, {
      method: 'POST', signal: opts.signal,
      headers: { 'Content-Type': 'application/json', apikey: CFG.chave, Authorization: 'Bearer ' + (session ? session.access_token : CFG.chave) },
      body: JSON.stringify(corpo),
    });
    let j = {};
    try { j = await r.json(); } catch (_) {}
    return { ok: r.ok, status: r.status, ...j };
  }

  /* ===== banco ===== */
  const ouvintes = new Set();
  // Versão (atualizado_em) de cada linha lida: o set() só grava se ninguém mudou a linha desde a leitura.
  const versoes = new Map();
  const chave = (c, i) => c + '/' + i;
  const CONFLITO = 'Alguém mudou isto enquanto você editava. Recarregue a página (Atualizar página) e faça de novo.';
  async function lerColecao(c) {
    let out = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await sb.from('docs').select('id,dados,atualizado_em').eq('colecao', c).order('id').range(de, de + 999);
      if (error) throw error;
      if (!de) for (const k of [...versoes.keys()]) if (k.startsWith(c + '/')) versoes.delete(k);
      for (const r of data) versoes.set(chave(c, r.id), r.atualizado_em);
      out = out.concat(data);
      if (data.length < 1000) break;
    }
    return out;
  }
  async function lerDoc(c, i) {
    if (c === 'config' && i === 'equipe') {
      const { data, error } = await sb.rpc('equipe_para_mim');
      if (error) throw error;
      return data;
    }
    const { data, error } = await sb.from('docs').select('dados,atualizado_em').eq('colecao', c).eq('id', i).maybeSingle();
    if (error) throw error;
    if (data) versoes.set(chave(c, i), data.atualizado_em); else versoes.delete(chave(c, i));
    return data ? data.dados : null;
  }
  const docSnap = (i, d) => ({ id: i, exists: d != null, data: () => d });
  async function rodar(o) {
    try {
      if (o.doc) o.ok(docSnap(o.id, await lerDoc(o.col, o.id)));
      else { const rows = await lerColecao(o.col); o.ok({ docs: rows.map((r) => docSnap(r.id, r.dados)), size: rows.length, empty: !rows.length, metadata: { fromCache: false } }); }
    } catch (e) { if (o.err) o.err({ code: 'erro', message: e.message }); }
  }
  function ouvir(o) { ouvintes.add(o); rodar(o); return () => ouvintes.delete(o); }
  function avisarMudanca(col) { for (const o of ouvintes) if (o.col === col) rodar(o); }
  async function atualizarTudo() { await Promise.all([...ouvintes].map(rodar)); }

  function docRef(col, id) {
    return {
      id,
      async get() { return docSnap(id, await lerDoc(col, id)); },
      async set(dados, opt) {
        if (opt && opt.merge && (await mesclar(col, id, dados))) return avisarMudanca(col);
        // opt.versao = versão de quando a tela de edição abriu (a releitura da lista não "desarma" a conferência).
        const v = opt && 'versao' in opt ? opt.versao : versoes.get(chave(col, id));
        let r;
        // Linha lida antes: só grava se continua na mesma versão. Linha nova: só cria se ninguém criou antes.
        if (v) r = await sb.from('docs').update({ dados }).eq('colecao', col).eq('id', id).eq('atualizado_em', v).select('atualizado_em');
        else r = await sb.from('docs').insert({ colecao: col, id, dados }).select('atualizado_em');
        if (r.error && r.error.code !== '23505') throw r.error;
        if (!r.error && !r.data.length) {
          // Zero linhas: ou a linha mudou (conflito) ou falta permissão (a versão no banco continua a mesma).
          const { data: agora } = await sb.from('docs').select('atualizado_em').eq('colecao', col).eq('id', id).maybeSingle();
          if (!agora || agora.atualizado_em === v) throw { code: 'sem_permissao', message: 'Sem permissão para mudar isto.' };
        }
        if (r.error || !r.data.length) { aviso(CONFLITO); throw { code: 'conflito', message: CONFLITO }; }
        versoes.set(chave(col, id), r.data[0].atualizado_em);
        avisarMudanca(col);
      },
      // Só os campos enviados mudam, mesclados no servidor: não desfaz o que outra pessoa gravou em outros campos.
      async update(dados) {
        if (!(await mesclar(col, id, dados))) throw { code: 'not_found', message: 'Documento não encontrado.' };
        avisarMudanca(col);
      },
      async delete() {
        const { error } = await sb.from('docs').delete().eq('colecao', col).eq('id', id);
        if (error) throw error;
        versoes.delete(chave(col, id));
        avisarMudanca(col);
      },
      onSnapshot(ok, err) { return ouvir({ doc: true, col, id, ok, err }); },
    };
  }
  async function mesclar(col, id, dados) {
    const { data, error } = await sb.rpc('docs_mesclar', { p_colecao: col, p_id: id, p_dados: dados });
    if (error) throw error;
    if (data) versoes.set(chave(col, id), data);
    return !!data;
  }
  const db = {
    collection: (col) => ({ doc: (id) => docRef(col, id), onSnapshot: (ok, err) => ouvir({ doc: false, col, ok, err }) }),
    doc: (path) => { const [c, i] = path.split('/'); return docRef(c, i); },
  };

  /* ===== arquivos ===== */
  const BALDE = 'arquivos';
  const links = new Map();
  async function linkAssinado(id) {
    const c = links.get(id);
    if (c && c.ate > Date.now()) return c.url;
    // Link curto (60 s), refeito a cada pedido: quem perder o acesso não continua abrindo o arquivo.
    const { data, error } = await sb.storage.from(BALDE).createSignedUrl(id, 60);
    if (error) throw error;
    links.set(id, { url: data.signedUrl, ate: Date.now() + 45 * 1000 });
    return data.signedUrl;
  }
  const assets = {
    async upload(blob, opt = {}) {
      if (blob.size > 20 * 1024 * 1024) throw { code: 'too_large' };
      const id = uid + '/' + crypto.randomUUID();
      const { error } = await sb.storage.from(BALDE).upload(id, blob, { contentType: opt.type || blob.type || 'application/octet-stream', cacheControl: '0' });
      if (error) throw error;
      // A URL é o caminho /_blob/<id>: o clique pede um link novo na hora (o de 60 s venceria na tela).
      return { id, sizeBytes: blob.size, url: '/_blob/' + encodeURIComponent(id) };
    },
    async delete(id) { await sb.storage.from(BALDE).remove([id]); },
  };
  // O app pede os arquivos em /_blob/<id> e os históricos em *.json: aqui vêm do Supabase.
  window.fetch = async (u, o) => {
    const s = typeof u === 'string' ? u : (u && u.url) || '';
    if (s.startsWith('/_blob/')) {
      await pronto;
      const { data, error } = await sb.storage.from(BALDE).download(decodeURIComponent(s.slice(7)));
      return error ? new Response(null, { status: 404 }) : new Response(data, { status: 200, headers: { 'Content-Type': data.type || 'application/octet-stream' } });
    }
    if (s === 'historico.json' || s === 'compras-historico.json') {
      await pronto;
      try {
        const d = await lerDoc('historico', s === 'historico.json' ? 'caixa' : 'compras');
        if (d) return new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } });
      } catch (_) {}
      return new Response('{}', { status: 404 });
    }
    return fetch0(u, o);
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="/_blob/"]');
    if (!a) return;
    e.preventDefault();
    const janela = window.open('', '_blank');
    linkAssinado(decodeURIComponent(a.getAttribute('href').slice(7)))
      .then((url) => { if (janela) janela.location = url; else location.href = url; })
      .catch(() => { if (janela) janela.close(); aviso('Não foi possível abrir o arquivo.'); });
  }, true);
  new MutationObserver(() => {
    document.querySelectorAll('img[src^="/_blob/"]').forEach((img) => {
      const id = decodeURIComponent(img.getAttribute('src').slice(7));
      img.removeAttribute('src');
      linkAssinado(id).then((url) => (img.src = url)).catch(() => {});
    });
  }).observe(document.documentElement, { childList: true, subtree: true });

  /* ===== leitura das notas ===== */
  const paraBase64 = (blob) => new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1]);
    r.onerror = falha;
    r.readAsDataURL(blob);
  });
  async function criarLeitura() {
    const st = await chamarFuncao('ler-nota', { acao: 'status' }).catch(() => ({}));
    if (!st.ligada) return null;
    return {
      async limits() { return { images: { maxCount: st.maxImagens || 4 } }; },
      async json(prompt, opt = {}) {
        const imagens = [];
        for (const b of opt.images || []) imagens.push({ tipo: b.type || 'image/jpeg', base64: await paraBase64(b) });
        let r;
        try { r = await chamarFuncao('ler-nota', { prompt, imagens }, { signal: opt.signal }); }
        catch (e) { throw { code: e && e.name === 'AbortError' ? 'cancelled' : 'erro' }; }
        if (r.status === 429) throw { code: 'rate_limited' };
        if (r.status === 403) throw { code: 'not_granted' };
        if (!r.ok || !r.resultado) throw { code: 'erro' };
        return r.resultado;
      },
    };
  }

  /* ===== downloads ===== */
  const downloads = {
    async save({ filename, data, type }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: type || 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    },
  };

  /* ===== quem está usando ===== */
  const user = {
    async id() { return uid; },
    async isOwner() { return false; },
    async can() { return true; },
    async me() { return { name: nomeMeu }; },
    async profiles(ids) {
      const { data } = await sb.rpc('nomes_equipe');
      const out = {};
      for (const i of ids) out[i] = { name: (data && data[i]) || '' };
      return out;
    },
  };

  window.claude = {
    async use(nome) {
      await pronto;
      if (nome === 'db') return db;
      if (nome === 'assets') return assets;
      if (nome === 'downloads') return downloads;
      if (nome === 'user') return user;
      if (nome === 'sample') return criarLeitura();
      return null;
    },
  };
  // Para as telas novas (equipe e envio) chamarem direto.
  window.nuvem = { sb, chamarFuncao, atualizarTudo, linkAssinado, versao: (c, i) => versoes.get(chave(c, i)) || null, get uid() { return uid; } };

  /* ===== versão nova do app ===== */
  // O celular guarda a página por até 10 min (GitHub Pages): ao abrir e no "Atualizar página", confere se saiu versão nova e recarrega.
  async function versaoNova() {
    try {
      const t = await (await fetch(location.pathname + '?v=' + Date.now(), { cache: 'no-store' })).text();
      const m = /window\.VERSAO_APP='([^']+)'/.exec(t);
      return m && window.VERSAO_APP && m[1] !== window.VERSAO_APP ? m[1] : null;
    } catch (_) { return null; }
  }
  const recarregarNova = (v) => {
    try { if (sessionStorage.getItem('recarregou') === v) return; sessionStorage.setItem('recarregou', v); } catch (_) {} // nunca entra em repetição
    location.replace(location.pathname + '?v=' + encodeURIComponent(v) + location.hash);
  };
  versaoNova().then((v) => { if (v) recarregarNova(v); });

  /* ===== topo: Atualizar página e Sair ===== */
  function botoesDoTopo() {
    const topo = document.querySelector('.top-in');
    if (!topo || document.getElementById('btnAtualizar')) return;
    const caixa = document.createElement('div');
    caixa.className = 'row-btns';
    caixa.style.cssText = 'gap:6px;flex-wrap:nowrap';
    caixa.innerHTML = '<button class="btn ghost sm" id="btnAtualizar" type="button">Atualizar página</button><button class="btn ghost sm" id="btnSair" type="button">Sair</button>';
    topo.appendChild(caixa);
    document.getElementById('btnAtualizar').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      b.textContent = 'Atualizando…';
      try { const v = await versaoNova(); if (v) { try { sessionStorage.removeItem('recarregou'); } catch (_) {} return recarregarNova(v); } await atualizarTudo(); aviso('Página atualizada.'); } finally { b.disabled = false; b.textContent = 'Atualizar página'; }
    };
    document.getElementById('btnSair').onclick = async () => { await sb.auth.signOut({ scope: 'local' }); location.reload(); };
  }

  /* ===== entrar e criar o administrador ===== */
  function telaEntrar(msg) {
    const codigo = (location.hash.match(/^#criar-admin=([A-Za-z0-9_-]{20,})$/) || [])[1];
    const main = document.getElementById('main');
    const abas = document.getElementById('tabs');
    if (abas) abas.hidden = true;
    main.innerHTML = codigo
      ? `<section class="card" style="max-width:420px;margin:24px auto"><h2 style="margin:0 0 6px">Criar o administrador</h2>
          <p class="muted" style="margin:0 0 12px">Este link serve uma vez. Quem criar aqui vira o administrador e cadastra o resto da equipe.</p>
          <form id="fEntrar" style="display:flex;flex-direction:column;gap:10px">
            <div class="field"><label for="enome">Seu nome</label><input class="inp" id="enome" autocomplete="name" required maxlength="80"></div>
            <div class="field"><label for="eemail">E-mail</label><input class="inp" id="eemail" type="email" autocomplete="email" required></div>
            <div class="field"><label for="esenha">Senha (8 letras ou mais)</label><input class="inp" id="esenha" type="password" autocomplete="new-password" minlength="8" required></div>
            ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}<button class="btn" type="submit">Criar e entrar</button></form></section>`
      : `<section class="card" style="max-width:420px;margin:24px auto"><h2 style="margin:0 0 6px">Entrar</h2>
          <p class="muted" style="margin:0 0 12px">Use o e-mail e a senha que o administrador cadastrou para você.</p>
          <form id="fEntrar" style="display:flex;flex-direction:column;gap:10px">
            <div class="field"><label for="eemail">E-mail</label><input class="inp" id="eemail" type="email" autocomplete="email" required></div>
            <div class="field"><label for="esenha">Senha</label><input class="inp" id="esenha" type="password" autocomplete="current-password" required></div>
            ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}<button class="btn" type="submit">Entrar</button>
            <p class="muted" style="margin:0;font-size:13px">Esqueceu a senha? Peça ao administrador para trocar.</p></form></section>`;
    document.getElementById('fEntrar').onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      const email = document.getElementById('eemail').value.trim(), senha = document.getElementById('esenha').value;
      if (codigo) {
        const r = await chamarFuncao('equipe', { acao: 'criar_admin', codigo, nome: document.getElementById('enome').value.trim(), email, senha });
        if (!r.ok) return telaEntrar(r.erro || 'Não foi possível criar agora.');
        history.replaceState(null, '', location.pathname);
      }
      const { error } = await sb.auth.signInWithPassword({ email, password: senha });
      if (error) return telaEntrar('E-mail ou senha incorretos.');
      location.reload();
    };
  }

  (async () => {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return telaEntrar();
    uid = session.user.id;
    nomeMeu = (session.user.user_metadata && session.user.user_metadata.nome) || '';
    botoesDoTopo();
    liberar();
  })();
})();
