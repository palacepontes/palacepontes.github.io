#!/usr/bin/env python3
"""Busca automática das notas fiscais de compra na Receita (NFeDistribuicaoDFe) e manda para o app.

PREPARADO, AINDA NÃO TESTADO com o certificado da empresa. Como funciona:
  1. Com o certificado digital A1 (.pfx) da Palace/Pontes, pergunta à Receita as notas emitidas contra o CNPJ
     desde o último número guardado (ultNSU).
  2. Cada nota volta como resumo (resNFe) ou completa (procNFe). A completa é guardada em `arquivos/sefaz/<chave>.xml`
     e vira um envio "novo" do tipo compra: aparece em "Enviados pela equipe" para quem lança, que lê o XML na hora.
  3. O resumo fica em `nfe_recebidas`. Para a Receita liberar o XML completo de um resumo, a empresa precisa dar
     "Ciência da Operação" (evento 210210, assinado com o certificado): `manifestar_ciencia` está esboçado abaixo.

Uso (no computador do escritório, de hora em hora, por exemplo):
  pip install requests cryptography
  export NFE_PFX=/caminho/certificado.pfx NFE_PFX_SENHA_ARQUIVO=/caminho/senha.txt NFE_CNPJ=00000000000000 NFE_UF=35
  export SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY_ARQUIVO=/caminho/chave.txt
  python3 buscar_nfe.py            # produção
  python3 buscar_nfe.py --teste    # só mostra o que viria, sem gravar nada

Cuidado: a Receita bloqueia por 1 hora quem consulta sem notas novas várias vezes seguidas (cStat 656).
Senhas e chaves ficam em arquivos fora do repositório (nunca no código).
"""
import base64
import gzip
import json
import os
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

import requests
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat, pkcs12

URL_DIST = "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx"
NS = {"nfe": "http://www.portalfiscal.inf.br/nfe"}


def ler_segredo(nome_env):
    caminho = os.environ.get(nome_env)
    if not caminho:
        sys.exit(f"Falta a variável {nome_env} (caminho do arquivo).")
    with open(caminho, encoding="utf-8") as f:
        return f.read().strip()


def certificado_pem(pfx_caminho, senha):
    """Converte o .pfx em dois arquivos temporários (certificado e chave) para a conexão com a Receita."""
    with open(pfx_caminho, "rb") as f:
        chave, cert, extras = pkcs12.load_key_and_certificates(f.read(), senha.encode())
    pasta = tempfile.mkdtemp(prefix="nfe-")
    c, k = os.path.join(pasta, "cert.pem"), os.path.join(pasta, "chave.pem")
    with open(c, "wb") as f:
        f.write(cert.public_bytes(Encoding.PEM))
        for e in extras or []:
            f.write(e.public_bytes(Encoding.PEM))
    with open(k, "wb") as f:
        f.write(chave.private_bytes(Encoding.PEM, PrivateFormat.TraditionalOpenSSL, NoEncryption()))
    os.chmod(k, 0o600)
    return c, k


def pedir_lote(cert, cnpj, uf, ult_nsu):
    corpo = f"""<?xml version="1.0" encoding="utf-8"?>
<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>
<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>
<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>1</tpAmb><cUFAutor>{uf}</cUFAutor>
<CNPJ>{cnpj}</CNPJ><distNSU><ultNSU>{int(ult_nsu):015d}</ultNSU></distNSU></distDFeInt>
</nfeDadosMsg></nfeDistDFeInteresse></soap12:Body></soap12:Envelope>"""
    r = requests.post(URL_DIST, data=corpo.encode(), cert=cert, timeout=60,
                      headers={"Content-Type": "application/soap+xml; charset=utf-8"})
    r.raise_for_status()
    ret = ET.fromstring(r.content).find(".//nfe:retDistDFeInt", NS)
    if ret is None:
        raise RuntimeError("Resposta da Receita sem retDistDFeInt.")
    docs = []
    for dz in ret.findall(".//nfe:docZip", NS):
        xml = gzip.decompress(base64.b64decode(dz.text)).decode("utf-8")
        docs.append({"nsu": int(dz.get("NSU")), "schema": dz.get("schema", ""), "xml": xml})
    return {
        "cStat": ret.findtext("nfe:cStat", namespaces=NS),
        "motivo": ret.findtext("nfe:xMotivo", namespaces=NS),
        "ultNSU": int(ret.findtext("nfe:ultNSU", "0", NS)),
        "maxNSU": int(ret.findtext("nfe:maxNSU", "0", NS)),
        "docs": docs,
    }


def resumo_da_nota(xml):
    """Tira chave, emitente, CNPJ, valor e data de um resNFe ou procNFe."""
    raiz = ET.fromstring(xml)
    pega = lambda *caminhos: next((raiz.findtext(c, namespaces=NS) for c in caminhos if raiz.findtext(c, namespaces=NS)), None)
    chave = pega(".//nfe:chNFe") or (re.search(r'Id="NFe(\d{44})"', xml) or [None, None])[1]
    return {
        "chave": chave,
        "emitente": pega(".//nfe:xNome", ".//nfe:emit/nfe:xNome"),
        "cnpj_emitente": pega(".//nfe:CNPJ", ".//nfe:emit/nfe:CNPJ"),
        "valor": float(pega(".//nfe:vNF", ".//nfe:ICMSTot/nfe:vNF") or 0) or None,
        "emitida_em": pega(".//nfe:dhEmi", ".//nfe:ide/nfe:dhEmi"),
        "numero": pega(".//nfe:ide/nfe:nNF"),
    }


class Supabase:
    def __init__(self, url, chave):
        self.url, self.h = url.rstrip("/"), {"apikey": chave, "Authorization": f"Bearer {chave}"}

    def ler_ult_nsu(self):
        r = requests.get(f"{self.url}/rest/v1/docs", headers=self.h, timeout=30,
                         params={"colecao": "eq.config", "id": "eq.nfe", "select": "dados"})
        r.raise_for_status()
        return int((r.json() or [{}])[0].get("dados", {}).get("ultNSU", 0))

    def gravar_ult_nsu(self, nsu):
        self._upsert("docs", {"colecao": "config", "id": "nfe", "dados": {"ultNSU": nsu, "em": agora()}})

    def _upsert(self, tabela, linha):
        r = requests.post(f"{self.url}/rest/v1/{tabela}", json=linha, timeout=30,
                          headers={**self.h, "Prefer": "resolution=merge-duplicates,return=minimal"})
        r.raise_for_status()

    def guardar_nota(self, info, xml, completa):
        caminho = None
        if completa:
            caminho = f"sefaz/{info['chave']}.xml"
            r = requests.post(f"{self.url}/storage/v1/object/arquivos/{caminho}", data=xml.encode(), timeout=60,
                              headers={**self.h, "Content-Type": "text/plain", "x-upsert": "true", "cache-control": "max-age=0"})
            r.raise_for_status()
            # Vira envio "novo": aparece para quem lança, que lê o XML direto no app.
            self._upsert("docs", {"colecao": "envios", "id": "sefaz-" + info["chave"], "dados": {
                "arquivo": {"id": caminho, "nome": f"NF-e {info['chave']}.xml", "tipo": "text/plain", "tamanho": len(xml)},
                "tipo": "compra", "obs": f"Baixada da Receita · {info.get('emitente') or ''}".strip(" ·"),
                "status": "novo", "origem": "sefaz", "criadoEm": agora()}})
            # Conferência do material já aberta (só produtos e quantidades): quem recebe confere, o administrador aprova.
            self._upsert("docs", {"colecao": "conferencias", "id": "cf-nfe-" + info["chave"], "dados": {
                "chave": info["chave"], "fornecedor": (info.get("emitente") or "").upper(), "numero": info.get("numero") or "",
                "data": (info.get("emitida_em") or "")[:10], "itens": itens_da_nota(xml) or [{"produto": "Nota inteira", "quant": None, "un": ""}],
                "status": "aguardando", "aprovacao": "pendente", "origem": "sefaz", "criadoEm": agora()}})
        self._upsert("nfe_recebidas", {**{k: v for k, v in info.items() if k != "numero"}, "situacao": "completa" if completa else "resumo", "xml_path": caminho})


def itens_da_nota(xml):
    """Produtos e quantidades de uma NF-e completa (procNFe), para a conferência do material."""
    raiz = ET.fromstring(xml)
    out = []
    for det in raiz.findall(".//nfe:det", NS):
        p = det.find("nfe:prod", NS)
        if p is None:
            continue
        q = p.findtext("nfe:qCom", namespaces=NS)
        out.append({"produto": (p.findtext("nfe:xProd", "", NS) or "")[:160], "quant": float(q) if q else None, "un": p.findtext("nfe:uCom", "", NS) or ""})
    return out


def manifestar_ciencia(cert, cnpj, chave):
    """Evento 210210 (Ciência da Operação) para liberar o XML completo de um resumo.
    Falta: montar o XML do evento, assinar com o certificado (xmldsig, ex.: biblioteca `signxml`) e enviar a
    NFeRecepcaoEvento4 do Ambiente Nacional. Deixado para o teste com o certificado real."""
    raise NotImplementedError("Ciência da Operação ainda não implementada (precisa assinar o XML com o certificado).")


def agora():
    return datetime.now(timezone.utc).isoformat()


def main():
    teste = "--teste" in sys.argv
    cnpj = re.sub(r"\D", "", os.environ.get("NFE_CNPJ", ""))
    uf = os.environ.get("NFE_UF", "35")
    if len(cnpj) != 14:
        sys.exit("Informe NFE_CNPJ com 14 números.")
    cert = certificado_pem(os.environ["NFE_PFX"], ler_segredo("NFE_PFX_SENHA_ARQUIVO"))
    banco = None if teste else Supabase(os.environ["SUPABASE_URL"], ler_segredo("SUPABASE_SERVICE_ROLE_KEY_ARQUIVO"))
    ult = int(os.environ.get("NFE_ULTNSU", "0")) if teste else banco.ler_ult_nsu()
    for _ in range(20):  # no máximo 20 lotes de 50 por vez
        lote = pedir_lote(cert, cnpj, uf, ult)
        print(f"Receita: {lote['cStat']} {lote['motivo']} · ultNSU {lote['ultNSU']} de {lote['maxNSU']} · {len(lote['docs'])} documento(s)")
        if lote["cStat"] == "656":
            print("Bloqueio de 1 hora por consulta sem notas novas. Tente mais tarde.")
            break
        for d in lote["docs"]:
            if not d["schema"].startswith(("resNFe", "procNFe")):
                continue  # eventos e cancelamentos ficam para depois
            info = resumo_da_nota(d["xml"])
            info["nsu"] = d["nsu"]
            completa = d["schema"].startswith("procNFe")
            print(("  completa " if completa else "  resumo   ") + json.dumps(info, ensure_ascii=False))
            if banco and info["chave"]:
                banco.guardar_nota(info, d["xml"], completa)
        ult = lote["ultNSU"]
        if banco:
            banco.gravar_ult_nsu(ult)
        if lote["cStat"] != "138" or ult >= lote["maxNSU"]:
            break


if __name__ == "__main__":
    main()
