// Leitura automática das notas (foto/PDF) com o Claude. Desligada até gravar o segredo ANTHROPIC_API_KEY.
// Só quem lança (permissão "ler") usa; teto de leituras por dia em LEITURAS_POR_DIA (padrão 300).
import Anthropic from "npm:@anthropic-ai/sdk@1.10.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
const CHAVE = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODELO = Deno.env.get("MODELO_LEITURA") ?? "claude-sonnet-5-5";
const TETO = Number(Deno.env.get("LEITURAS_POR_DIA") ?? "300");
const TIPOS = ["image/jpeg", "image/png", "image/webp", "image/gif"];
// O Claude recusa imagem acima de 5 MB; o app já reduz as fotos (até 2000 px), então 4 imagens cabem em 16 MB.
const MAX_IMAGEM = 5 * 1024 * 1024, MAX_TOTAL = 16 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let b: { acao?: string; prompt?: string; imagens?: { tipo: string; base64: string }[] };
  try { b = await req.json(); } catch { return resp({ erro: "Pedido inválido." }, 400); }
  if (b.acao === "status") return resp({ ligada: !!CHAVE, maxImagens: 4 });
  if (!CHAVE) return resp({ erro: "desligada" }, 503);

  const comoEle = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  const { data: podeLer } = await comoEle.rpc("pode", { p: "ler" });
  if (podeLer !== true) return resp({ erro: "sem_permissao" }, 403);
  if (typeof b.prompt !== "string" || b.prompt.length > 200_000) return resp({ erro: "Pedido inválido." }, 400);
  const imagens = (b.imagens ?? []).filter((i) => TIPOS.includes(i.tipo) && typeof i.base64 === "string").slice(0, 4);
  if (imagens.some((i) => i.base64.length > MAX_IMAGEM) || imagens.reduce((s, i) => s + i.base64.length, 0) > MAX_TOTAL) {
    return resp({ erro: "grande" }, 413);
  }

  const adm = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // Reserva a leitura (o teto vale mesmo com pedidos ao mesmo tempo) e devolve se não der certo.
  const { data: dentro } = await adm.rpc("contar_leitura", { p_teto: TETO });
  if (dentro !== true) { await adm.rpc("devolver_leitura"); return resp({ erro: "limite" }, 429); }
  let deuCerto = false;

  try {
    const claude = new Anthropic({ apiKey: CHAVE });
    const msg = await claude.messages.create({
      model: MODELO,
      max_tokens: 8000,
      messages: [{
        role: "user",
        content: [
          ...imagens.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.tipo as "image/jpeg", data: i.base64 } })),
          { type: "text" as const, text: b.prompt + "\n\nResponda só com o JSON, sem texto antes ou depois." },
        ],
      }],
    });
    const texto = msg.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    const ini = texto.indexOf("{"), fim = texto.lastIndexOf("}");
    if (ini < 0 || fim < ini) return resp({ erro: "sem_json" }, 502);
    const resultado = JSON.parse(texto.slice(ini, fim + 1));
    deuCerto = true;
    return resp({ resultado });
  } catch (_e) {
    return resp({ erro: "falhou" }, 502);
  } finally {
    if (!deuCerto) await adm.rpc("devolver_leitura");
  }
});
