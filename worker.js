/* Painel P-85 no navegador — o Python roda aqui (Pyodide), fora da tela.
   Carrega o MESMO app.py do painel local, com as bases da pasta dados/ do repositório, e
   responde às requisições do app Dash que o service worker (sw.js) encaminha. */
'use strict';
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
importScripts(PYODIDE + 'pyodide.js');

let py = null, pronto = null, cfg = null;
const aviso = msg => postMessage({ tipo: 'progresso', msg });
const caminho = p => p.split('/').map(encodeURIComponent).join('/');
// O repositório de dados é PRIVADO: tudo é lido pela API com o token que o login abriu.
// cfg.origem só existe no teste local (127.0.0.1): os arquivos vêm do próprio servidor.
const API = () => `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
const cabecalhos = accept => ({ Accept: accept, Authorization: 'Bearer ' + cfg.token, 'X-GitHub-Api-Version': '2022-11-28' });
const porque = s => s === 401 ? 'token inválido ou expirado' : s === 403 || s === 404 ? 'o token não tem acesso ao repositório de dados' : 'HTTP ' + s;
// Conexão que cai no meio (Wi-Fi, VPN, rede instável) aparece como "Failed to fetch": tenta de novo
// algumas vezes antes de desistir, e o erro final diz qual arquivo falhou.
const espera = ms => new Promise(ok => setTimeout(ok, ms));
async function buscar(url, opts, rotulo, ler) {
  let ultimo = null;
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const r = await fetch(url, opts);
      if (r.ok) return await ler(r);
      if (r.status !== 429 && r.status < 500) throw Object.assign(new Error(`${rotulo} (${porque(r.status)})`), { definitivo: true });
      ultimo = new Error(`${rotulo} (${porque(r.status)})`);
    } catch (e) {
      if (e.definitivo) throw e;
      ultimo = new Error(`${rotulo} (falha de conexão: ${e.message})`);
    }
    if (tentativa < 4) await espera(1500 * tentativa);
  }
  throw ultimo;
}
function baixar(p) {
  const url = cfg.origem ? cfg.origem + caminho(p) : `${API()}/contents/${caminho(p)}?ref=${cfg.branch}`;
  const opts = cfg.origem ? { cache: 'no-store' } : { cache: 'no-store', headers: cabecalhos('application/vnd.github.raw') };
  return buscar(url, opts, `não baixou ${p}`, async r => new Uint8Array(await r.arrayBuffer()));
}
function listar() {
  const url = cfg.origem ? cfg.origem + '__arvore.json' : `${API()}/git/trees/${cfg.branch}?recursive=1`;
  const opts = cfg.origem ? { cache: 'no-store' } : { cache: 'no-store', headers: cabecalhos('application/vnd.github+json') };
  return buscar(url, opts, 'não leu a lista de arquivos do repositório',
    async r => (await r.json()).tree.filter(t => t.type === 'blob').map(t => t.path));
}
// No máximo n downloads ao mesmo tempo (13 de uma vez, com bases de 10 MB, derrubava conexões fracas).
async function emLotes(itens, n, fn) {
  const fila = itens.slice();
  await Promise.all(Array.from({ length: Math.min(n, fila.length) }, async () => { while (fila.length) await fn(fila.shift()); }));
}
const ehCodigo = p => p === 'app.py' || /^painel_p85\/[^/]+\.py$/.test(p) || p.startsWith('assets/') || p === 'comentarios.json';
const ehBase = p => /^dados\/[^/]+\.(xlsx|xlsb)$/i.test(p) && !/(^|\/)~\$/.test(p);
const ehDiaria = n => /(Spool_Map|Joint_Traceability|Joint_Map|MAP.*JUNTAS)/i.test(n);

const PY = `
import os, sys, json, time, pickle, hashlib
from pathlib import Path

CACHE = '/cache/dataset.pkl'
tempos = {}

def _limpar():
    for m in [m for m in list(sys.modules) if m == 'app' or m.startswith('painel_p85')]:
        del sys.modules[m]

def _assinatura():
    # Vale enquanto as bases (nome e tamanho) e o código de leitura forem os mesmos.
    h = hashlib.sha256()
    for n in sorted(os.listdir('/dados')):
        h.update(f"{n}:{os.path.getsize('/dados/' + n)};".encode())
    for n in sorted(os.listdir('/p85/painel_p85')):
        if n.endswith('.py'):
            h.update(Path('/p85/painel_p85/' + n).read_bytes())
    return h.hexdigest()

def _carregar_com_cache(montar):
    def carregar():
        t = time.time(); assin = _assinatura()
        try:
            with open(CACHE, 'rb') as f:
                guardada, ds = pickle.load(f)
            if guardada == assin:
                tempos['bases'] = round(time.time() - t, 1); tempos['cache'] = True
                return ds
        except Exception:
            pass
        ds = montar()
        tempos['bases'] = round(time.time() - t, 1); tempos['cache'] = False
        try:
            with open(CACHE, 'wb') as f:
                pickle.dump((assin, ds), f, protocol=pickle.HIGHEST_PROTOCOL)
        except Exception:
            pass
        return ds
    return carregar

def carregar_app(prefixo):
    global painel, cliente
    os.environ['DASH_REQUESTS_PATHNAME_PREFIX'] = prefixo
    if '/p85' not in sys.path:
        sys.path.insert(0, '/p85')
    _limpar()
    from painel_p85 import config
    config.PASTA_DADOS = Path('/dados')
    from painel_p85 import dados
    dados.carregar = _carregar_com_cache(dados.montar)
    t = time.time()
    import app as painel
    tempos['app'] = round(time.time() - t, 1)
    cliente = painel.server.test_client()
    from painel_p85 import metricas
    ds = painel.DS
    g = metricas.avanco_ponderado_grupos(ds)
    sem = painel.SEM_ATUAL
    return json.dumps(dict(
        data_base=f"{ds.data_base:%Y-%m-%d}", semana=int(sem),
        escopo_t=float(g['escopo_t'].sum()), acum_t=float(g['acum_t'].sum()),
        semana_t=float(metricas.kpis(ds, [sem])['peso_semana_t']),
        alertas=[str(a) for a in ds.alertas],
        arquivos={k: (v.name if v else None) for k, v in ds.arquivos.items()},
        tempos=tempos,
    ))

def responder(metodo, caminho, consulta, cabecalhos, corpo):
    r = cliente.open(caminho, method=metodo, query_string=consulta,
                     headers=[tuple(h) for h in cabecalhos], data=bytes(corpo) if corpo is not None else None)
    return r.status_code, [list(h) for h in r.headers.items()], r.get_data()
`;

async function iniciar(c) {
  cfg = c;
  aviso('Carregando o Python no navegador…');
  py = await loadPyodide({ indexURL: PYODIDE });
  await py.loadPackage(['pandas', 'micropip']);
  aviso('Instalando os pacotes do painel (Dash, Plotly, openpyxl)…');
  await py.runPythonAsync(`import micropip\nawait micropip.install(['dash==${c.dash}', 'openpyxl', 'pyxlsb'])`);
  aviso('Lendo o código e as bases do repositório…');
  const arvore = await listar();
  const FS = py.FS;
  for (const d of ['/p85', '/dados', '/cache']) { try { FS.mkdirTree(d); } catch (e) {} }
  // /cache fica no IndexedDB do navegador: guarda o cálculo das bases entre uma visita e outra.
  try { FS.mount(FS.filesystems.IDBFS, {}, '/cache'); await sincronizar(true); } catch (e) {}
  const codigo = arvore.filter(ehCodigo), bases = arvore.filter(ehBase);
  const todos = codigo.concat(bases);
  await emLotes(todos, 4, async p => {
    const dado = await baixar(p);
    const destino = p.startsWith('dados/') ? '/dados/' + p.slice(6) : '/p85/' + p;
    try { FS.mkdirTree(destino.split('/').slice(0, -1).join('/')); } catch (e) {}
    FS.writeFile(destino, dado);
  });
  aviso('Calculando o painel com as bases (cerca de 1 a 2 minutos)…');
  py.runPython(PY);
  const r = JSON.parse(py.globals.get('carregar_app')(cfg.prefixo));
  sincronizar(false);
  return r;
}
const sincronizar = carregar => new Promise(ok => { try { py.FS.syncfs(carregar, () => ok()); } catch (e) { ok(); } });

// Bases novas carregadas pelo usuário: trocam as diárias em /dados e recarregam o app.
async function trocarBases(arquivos) {
  const FS = py.FS, antigas = {};
  for (const n of FS.readdir('/dados')) if (ehDiaria(n)) { antigas[n] = FS.readFile('/dados/' + n); FS.unlink('/dados/' + n); }
  for (const a of arquivos) FS.writeFile('/dados/' + a.nome, a.bytes);
  try { const r = JSON.parse(py.globals.get('carregar_app')(cfg.prefixo)); sincronizar(false); return r; }
  catch (e) {
    // Bases recusadas: volta às anteriores para o painel continuar de pé.
    for (const a of arquivos) { try { FS.unlink('/dados/' + a.nome); } catch (x) {} }
    for (const [n, d] of Object.entries(antigas)) FS.writeFile('/dados/' + n, d);
    py.globals.get('carregar_app')(cfg.prefixo);
    throw e;
  }
}

function responder(m) {
  const res = py.globals.get('responder')(m.method, m.path, m.query, m.headers, m.body ? new Uint8Array(m.body) : null);
  const [status, headers, corpo] = res.toJs();
  res.destroy();
  const u8 = corpo instanceof Uint8Array ? corpo : new Uint8Array(corpo);
  return { status, headers, body: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) };
}

onmessage = async ev => {
  const m = ev.data;
  if (m.tipo === 'req') {
    const porta = ev.ports[0];
    try { await pronto; const r = responder(m); porta.postMessage(r, [r.body]); }
    catch (e) { porta.postMessage({ status: 500, headers: [['Content-Type', 'text/plain; charset=utf-8']], body: new TextEncoder().encode(String(e && e.message || e)).buffer }); }
    return;
  }
  try {
    let valor;
    if (m.tipo === 'iniciar') { pronto = iniciar(m.cfg); valor = await pronto; }
    else if (m.tipo === 'bases') { await pronto; valor = await trocarBases(m.arquivos); }
    postMessage({ id: m.id, ok: true, valor });
  } catch (e) {
    const linhas = String(e && e.message || e).split('\n').filter(Boolean);
    postMessage({ id: m.id, ok: false, erro: linhas[linhas.length - 1] || 'erro', detalhe: linhas.slice(-25).join('\n') });
  }
};
