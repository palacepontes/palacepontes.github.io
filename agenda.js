// Agenda: compromissos (reuniões, entregas, visitas, pagamentos combinados), com repetição semanal ou mensal.
// Mostra junto, só para leitura, as contas que vencem no dia. Usa as funções e o estado do app (S, db, can, render…).
(() => {
  S.agenda = S.agenda || []; S.agForm = null;
  TABS.splice(1, 0, ['agenda', 'Agenda', '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', () => can('verLanc')]);

  const hojeS = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const mais = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const SEM = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const nomeDia = (iso) => { const h = hojeS(); if (iso === h) return 'Hoje'; if (iso === mais(h, 1)) return 'Amanhã'; if (iso === mais(h, -1)) return 'Ontem';
    const d = new Date(iso + 'T12:00:00'); return SEM[d.getDay()][0].toUpperCase() + SEM[d.getDay()].slice(1) + ', ' + fmtD(iso); };

  // Cada ocorrência do compromisso entre `de` e `ate` (repetição semanal: mesmo dia da semana; mensal: mesmo dia do mês,
  // ou o último dia nos meses mais curtos).
  function ocorrencias(c, de, ate) {
    if (!c.data) return [];
    if (!c.repetir) return c.data >= de && c.data <= ate ? [c.data] : [];
    const out = [];
    if (c.repetir === 'semanal') { for (let d = c.data; d <= ate; d = mais(d, 7)) if (d >= de) out.push(d); return out; }
    const [y0, m0, d0] = c.data.split('-').map(Number);
    for (let k = 0; ; k++) {
      const y = y0 + Math.floor((m0 - 1 + k) / 12), m = ((m0 - 1 + k) % 12) + 1, ult = new Date(y, m, 0).getDate();
      const d = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d0, ult)).padStart(2, '0')}`;
      if (d > ate) return out; if (d >= de) out.push(d);
    }
  }
  const feito = (c, dia) => (c.repetir ? (c.feitos || []).includes(dia) : !!c.feito);
  function itens(de, ate) {
    const l = [];
    for (const c of S.agenda) for (const dia of ocorrencias(c, de, ate)) l.push({ c, dia, feito: feito(c, dia) });
    return l.sort((a, b) => (a.dia + (a.c.hora || '99')).localeCompare(b.dia + (b.c.hora || '99')));
  }
  window.agendaDeHoje = () => itens(hojeS(), hojeS()).filter((x) => !x.feito);

  function linha(x, antes = '') {
    const c = x.c, k = esc(c.id + '|' + x.dia);
    return `<div class="item ag${x.feito ? ' ag-ok' : ''}" style="cursor:default">
      <button class="ag-chk" data-agfeito="${k}" aria-label="${x.feito ? 'Desmarcar' : 'Marcar como feito'}" aria-pressed="${x.feito}">${x.feito ? '✓' : ''}</button>
      <span style="min-width:0;display:flex;flex-direction:column"><span class="t">${c.hora ? `<b class="num">${esc(c.hora)}</b> · ` : ''}${esc(c.titulo)}</span>
        <span class="s">${[antes, c.local, c.obs, c.repetir && `repete ${c.repetir === 'semanal' ? 'toda semana' : 'todo mês'}`].filter(Boolean).map(esc).join(' · ')}</span></span>
      <span class="r"><button class="btn ghost sm" data-agedit="${esc(c.id)}">Editar</button></span></div>`;
  }
  function form() {
    const f = S.agForm;
    return `<section class="card"><h3 style="font-size:16px">${f.id ? 'Editar compromisso' : 'Novo compromisso'}</h3>
      <div class="field"><label for="agt">O quê</label><input class="inp" id="agt" data-agf="titulo" maxlength="120" value="${esc(f.titulo)}" placeholder="Ex.: reunião com a MICROSAL"></div>
      <div class="ag-2"><div class="field"><label for="agd">Dia</label><input class="inp" id="agd" type="date" data-agf="data" value="${esc(f.data)}"></div>
        <div class="field"><label for="agh">Hora (se tiver)</label><input class="inp" id="agh" type="time" data-agf="hora" value="${esc(f.hora)}"></div></div>
      <div class="field"><label for="agl">Onde (se tiver)</label><input class="inp" id="agl" data-agf="local" maxlength="120" value="${esc(f.local)}"></div>
      <div class="field"><label for="ago">Anotação</label><textarea class="inp" id="ago" data-agf="obs" rows="2" maxlength="500">${esc(f.obs)}</textarea></div>
      <div class="field"><label for="agr">Repetir</label><select class="inp" id="agr" data-agf="repetir">
        ${[['', 'Não repete'], ['semanal', 'Toda semana'], ['mensal', 'Todo mês']].map(([v, t]) => `<option value="${v}"${f.repetir === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="row-btns"><button class="btn" data-agsalvar>Salvar</button><button class="btn ghost" data-agcancel>Cancelar</button>
        ${f.id ? '<button class="btn ghost" data-agapagar style="color:var(--out)">Apagar</button>' : ''}</div></section>`;
  }
  function vAgenda() {
    if (S.agForm) return form();
    const h = hojeS(), ate = mais(h, 30);
    const atrasados = S.agenda.filter((c) => !c.repetir && !c.feito && c.data && c.data < h && c.data >= mais(h, -30)).map((c) => ({ c, dia: c.data, feito: false }));
    const lista = itens(h, ate);
    const contas = can('verValores') && window.contasAPagar ? window.contasAPagar().filter((x) => x.venc && x.venc >= h && x.venc <= ate) : [];
    const dias = [...new Set(lista.map((x) => x.dia).concat(contas.map((x) => x.venc)))].sort();
    if (!dias.includes(h)) dias.unshift(h);
    const bloco = (dia) => {
      const l = lista.filter((x) => x.dia === dia), cs = contas.filter((x) => x.venc === dia);
      return `<section class="card"><h3 style="font-size:16px">${nomeDia(dia)}</h3>${l.length || cs.length ? `<div class="list">${l.map(linha).join('')}
        ${cs.map((x) => `<div class="item" style="cursor:default"><span class="ico s">$</span><span style="min-width:0;display:flex;flex-direction:column"><span class="t">Vence: ${esc(x.fornecedor)}</span><span class="s">conta a pagar${x.numero ? ' · nota ' + esc(x.numero) : ''}</span></span><span class="r"><b class="num">${BRL(x.valor)}</b></span></div>`).join('')}</div>`
        : '<p class="muted" style="margin:0">Nada marcado.</p>'}</section>`;
    };
    return `<div class="row-btns"><button class="btn" data-agnovo>+ Novo compromisso</button></div>
      ${atrasados.length ? `<section class="card"><h3 style="font-size:16px" class="out">Ficaram para trás</h3><div class="list">${atrasados.map((x) => linha(x, 'era ' + fmtD(x.dia))).join('')}</div></section>` : ''}
      ${dias.map(bloco).join('')}
      <p class="muted" style="margin:0;font-size:13px">Mostra os próximos 30 dias.${can('verValores') ? ' As contas que vencem aparecem sozinhas, a partir das notas lançadas.' : ''}</p>`;
  }
  VIEWS.agenda = () => (can("verLanc") ? vAgenda() : "");

  const inicio0 = VIEWS.inicio;
  VIEWS.inicio = () => {
    const html = inicio0(), l = window.agendaDeHoje();
    if (!l.length) return html;
    const b = `<button class="banner aviso" data-go="agenda"><b>Hoje na agenda:</b> ${l.slice(0, 3).map((x) => (x.c.hora ? x.c.hora + ' ' : '') + esc(x.c.titulo)).join(' · ')}${l.length > 3 ? ` e mais ${l.length - 3}` : ''}</button>`;
    const i = html.indexOf('</section>');
    return i < 0 ? b + html : html.slice(0, i + 10) + b + html.slice(i + 10);
  };

  const vazio = () => ({ id: null, titulo: '', data: hojeS(), hora: '', local: '', obs: '', repetir: '' });
  document.addEventListener('input', (e) => { const k = e.target.dataset.agf; if (k && S.agForm) S.agForm[k] = e.target.value; });
  document.addEventListener('change', (e) => { const k = e.target.dataset.agf; if (k && S.agForm) S.agForm[k] = e.target.value; });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (!('agnovo' in d || 'agcancel' in d || 'agsalvar' in d || 'agapagar' in d || d.agedit || d.agfeito)) return;
    try {
      if ('agnovo' in d) { S.agForm = vazio(); render(); return document.getElementById('agt')?.focus(); }
      if ('agcancel' in d) { S.agForm = null; return render(); }
      if (d.agedit) { const c = S.agenda.find((x) => x.id === d.agedit); if (c) { S.agForm = { ...vazio(), ...c, id: c.id }; render(); window.scrollTo(0, 0); } return; }
      if ('agsalvar' in d) {
        const f = S.agForm; const titulo = (f.titulo || '').trim();
        if (!titulo) return toast('Escreva o que é o compromisso.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data || '')) return toast('Escolha o dia.');
        b.disabled = true;
        const dados = { titulo: titulo.slice(0, 120), data: f.data, hora: f.hora || '', local: (f.local || '').trim().slice(0, 120), obs: (f.obs || '').trim().slice(0, 500), repetir: ['semanal', 'mensal'].includes(f.repetir) ? f.repetir : '' };
        if (f.id) await db.collection('agenda').doc(f.id).update(dados);
        else await db.collection('agenda').doc('ag' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).set({ ...dados, feito: false, feitos: [], criadoPor: S.me, criadoEm: nowISO() });
        S.agForm = null; render(); return toast('Compromisso salvo.');
      }
      if ('agapagar' in d) {
        if (!confirm('Apagar este compromisso' + (S.agForm.repetir ? ' (todas as repetições)' : '') + '?')) return;
        await db.collection('agenda').doc(S.agForm.id).delete(); S.agForm = null; render(); return toast('Compromisso apagado.');
      }
      if (d.agfeito) {
        const [id, dia] = d.agfeito.split('|'); const c = S.agenda.find((x) => x.id === id); if (!c) return;
        if (c.repetir) { const f = new Set(c.feitos || []); f.has(dia) ? f.delete(dia) : f.add(dia); await db.collection('agenda').doc(id).update({ feitos: [...f].sort().slice(-200) }); }
        else await db.collection('agenda').doc(id).update({ feito: !c.feito });
      }
    } catch (_) { b.disabled = false; toast('Não foi possível salvar agora. Tente de novo.'); }
  });
})();
