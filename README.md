# Caixa Palace e Pontes

Controle financeiro (caixa, compras, relatórios de pagamento e ponto) da Palace e Pontes.

- **Site:** página única (`index.html`) publicada pelo GitHub Pages. `nuvem.js` liga o app ao Supabase (login, banco, arquivos).
- **Banco:** Supabase (`supabase/migrations`). As permissões valem no servidor:
  - **Só envia arquivos:** guarda arquivos no rascunho do dia (com valor e observação) e vê só o total desse rascunho.
    Depois de tocar em "Enviar para o escritório", não vê mais esses arquivos, nem totais, nem lançamentos.
  - **Lança e confere / Gestor / Administrador:** como no app original.
- **Equipe:** Ajustes > Equipe > Cadastrar pessoa (e-mail e senha provisória). Não existe cadastro aberto.
- **Primeiro administrador:** link único `…/#criar-admin=<código>` (some depois de usado).
- **Atualizar página:** botão no topo; busca de novo tudo o que a equipe enviou.
- **Leitura automática de foto/PDF:** função `ler-nota`, desligada até gravar o segredo `ANTHROPIC_API_KEY` no Supabase
  (conta paga da Anthropic; teto em `LEITURAS_POR_DIA`). Sem ela, o XML da NF-e continua sendo lido e o resto é digitado.
- **Nota fiscal automática (preparado, falta testar):** `scripts/nfe/buscar_nfe.py` baixa da Receita as notas emitidas
  contra o CNPJ com o certificado A1 e manda para "Enviados pela equipe". Veja o começo do arquivo.

Os dados (planilhas e históricos) não ficam neste repositório: estão só no banco.
