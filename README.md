# Painel BrasFELS P-85 — site

Só a interface. Nenhum dado, relatório, planilha ou código do painel fica neste repositório.

- O código do painel, as bases e os relatórios ficam no repositório **privado** `painel-p85`.
- O site só abre com login. O `acesso.json` guarda o token do repositório privado criptografado
  (AES-GCM, chave PBKDF2-SHA256 de "usuario:senha", 600 mil iterações); sem o login certo, nada é lido.
- O painel roda no navegador (Pyodide): é o mesmo `app.py` do painel local, lido do repositório privado.
- "Atualizar bases" troca o Spool Map e o Joint Map e grava no repositório privado.
- Para trocar o token ou a senha: `ferramentas/gerar_acesso.py` no repositório do painel.
