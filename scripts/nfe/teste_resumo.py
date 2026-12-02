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
print("ok")
