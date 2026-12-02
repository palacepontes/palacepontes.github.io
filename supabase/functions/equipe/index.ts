// Cadastro da equipe (só o servidor cria contas; o cadastro público fica desligado).
// Ações: criar_admin (link de primeiro acesso, vale `usos` vezes), criar, senha, remover.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const PAPEIS = ["envio", "lanca", "gestor", "admin"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
const erro = (mensagem: string, status = 400) => resp({ erro: mensagem }, status);

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function igual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const emailOk = (e: unknown) => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;
const senhaOk = (s: unknown) => typeof s === "string" && s.length >= 8 && s.length <= 72;
const nomeOk = (n: unknown) => typeof n === "string" && n.trim().length >= 2 && n.trim().length <= 80;

const adm = createClient(URL_, SERVICO, { auth: { persistSession: false } });

async function lerEquipe() {
  const { data } = await adm.from("docs").select("dados").eq("colecao", "config").eq("id", "equipe").maybeSingle();
  const d = (data?.dados ?? {}) as { membros?: Record<string, unknown> };
  return { ...d, membros: d.membros ?? {} } as { membros: Record<string, any> };
}
async function gravarEquipe(e: { membros: Record<string, unknown> }) {
  const { error } = await adm.from("docs").upsert({ colecao: "config", id: "equipe", dados: e });
  if (error) throw error;
}
async function criarConta(email: string, senha: string, nome: string) {
  const { data, error } = await adm.auth.admin.createUser({ email: email.toLowerCase(), password: senha, email_confirm: true, user_metadata: { nome } });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) throw new Error("Já existe uma conta com esse e-mail.");
    throw new Error("Não foi possível criar a conta. Confira o e-mail e a senha.");
  }
  return data.user.id;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return erro("Use POST.", 405);
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return erro("Pedido inválido."); }

  try {
    if (b.acao === "criar_admin") {
      if (!nomeOk(b.nome) || !emailOk(b.email) || !senhaOk(b.senha) || typeof b.codigo !== "string") return erro("Preencha nome, e-mail e uma senha de 8 letras ou mais.");
      const { data } = await adm.from("docs").select("dados").eq("colecao", "config").eq("id", "setup").maybeSingle();
      const setup = (data?.dados ?? {}) as { hash?: string; usos?: number };
      const hash = setup.hash;
      if (!hash) return erro("Este link já foi usado. Entre com o e-mail e a senha do administrador.", 410);
      if (!igual(await sha256(b.codigo), hash)) return erro("Link inválido.", 403);
      const id = await criarConta(b.email, b.senha, b.nome.trim());
      const eq = await lerEquipe();
      eq.membros[id] = { nome: b.nome.trim(), papel: "admin", perms: {} };
      await gravarEquipe(eq);
      // O link vale para `usos` administradores (padrão 1; o dono e o sócio = 2) e depois some.
      const resta = (Number(setup.usos) || 1) - 1;
      if (resta > 0) await adm.from("docs").update({ dados: { ...setup, usos: resta } }).eq("colecao", "config").eq("id", "setup");
      else await adm.from("docs").delete().eq("colecao", "config").eq("id", "setup");
      return resp({ ok: true });
    }

    // As outras ações: só administrador logado.
    const auth = req.headers.get("Authorization") ?? "";
    const comoEle = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await comoEle.auth.getUser();
    if (!u?.user) return erro("Entre de novo.", 401);
    const { data: ehAdmin } = await comoEle.rpc("pode", { p: "admin" });
    if (ehAdmin !== true) return erro("Só o administrador faz isso.", 403);

    if (b.acao === "criar") {
      if (!nomeOk(b.nome) || !emailOk(b.email) || !senhaOk(b.senha)) return erro("Preencha nome, e-mail e uma senha de 8 letras ou mais.");
      const papel = PAPEIS.includes(b.papel) ? b.papel : "envio";
      const id = await criarConta(b.email, b.senha, b.nome.trim());
      const eq = await lerEquipe();
      eq.membros[id] = { nome: b.nome.trim(), papel, perms: {}, email: b.email.toLowerCase() };
      await gravarEquipe(eq);
      return resp({ ok: true, id });
    }
    if (b.acao === "senha") {
      if (typeof b.id !== "string" || !senhaOk(b.senha)) return erro("A senha precisa ter 8 letras ou mais.");
      const eq = await lerEquipe();
      if (!eq.membros[b.id]) return erro("Pessoa não encontrada na equipe.", 404);
      const { error } = await adm.auth.admin.updateUserById(b.id, { password: b.senha });
      if (error) return erro("Não foi possível trocar a senha.");
      return resp({ ok: true });
    }
    if (b.acao === "remover") {
      if (typeof b.id !== "string") return erro("Pessoa não informada.");
      if (b.id === u.user.id) return erro("Você não pode remover a si mesmo.");
      const eq = await lerEquipe();
      delete eq.membros[b.id];
      await gravarEquipe(eq);
      // Bloqueia o login (dá para desfazer pelo painel do Supabase).
      await adm.auth.admin.updateUserById(b.id, { ban_duration: "876000h" });
      return resp({ ok: true });
    }
    return erro("Ação desconhecida.");
  } catch (e) {
    return erro(e instanceof Error && /e-mail|conta/.test(e.message) ? e.message : "Não foi possível concluir agora. Tente de novo.", 500);
  }
});
