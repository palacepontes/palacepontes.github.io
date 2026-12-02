# Confere a leitura do resumo de nota (roda sem certificado): python3 teste_resumo.py
import base64, gzip, importlib.util, sys, types
for m in ("requests", "cryptography", "cryptography.hazmat", "cryptography.hazmat.primitives", "cryptography.hazmat.primitives.serialization"):
    sys.modules.setdefault(m, types.ModuleType(m))
s = sys.modules["cryptography.hazmat.primitives.serialization"]
for n in ("Encoding", "NoEncryption", "PrivateFormat", "pkcs12"): setattr(s, n, None)
spec = importlib.util.spec_from_file_location("b", "buscar_nfe.py"); b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
res = '<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>35261212345678000190550010000534791000534790</chNFe><CNPJ>12345678000190</CNPJ><xNome>TRES IRMAOS LTDA</xNome><dhEmi>2026-11-30T10:00:00-03:00</dhEmi><vNF>286.02</vNF></resNFe>'
i = b.resumo_da_nota(res)
assert i["chave"].endswith("534790") and i["valor"] == 286.02 and i["emitente"] == "TRES IRMAOS LTDA", i
assert gzip.decompress(base64.b64decode(base64.b64encode(gzip.compress(res.encode())))).decode() == res
proc = '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe35261212345678000190550010000534791000534790"><ide><nNF>53479</nNF><dhEmi>2026-11-30T10:00:00-03:00</dhEmi></ide><emit><CNPJ>12345678000190</CNPJ><xNome>TRES IRMAOS</xNome></emit><det nItem="1"><prod><xProd>ARROZ 5KG</xProd><uCom>PCT</uCom><qCom>40.0000</qCom></prod></det><det nItem="2"><prod><xProd>FEIJAO 1KG</xProd><uCom>PCT</uCom><qCom>120</qCom></prod></det><total><ICMSTot><vNF>286.02</vNF></ICMSTot></total></infNFe></NFe></nfeProc>'
it = b.itens_da_nota(proc); r2 = b.resumo_da_nota(proc)
assert it == [{"produto": "ARROZ 5KG", "quant": 40.0, "un": "PCT"}, {"produto": "FEIJAO 1KG", "quant": 120.0, "un": "PCT"}], it
assert r2["numero"] == "53479" and r2["chave"].endswith("534790"), r2
print("ok")
