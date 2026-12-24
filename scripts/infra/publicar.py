#!/usr/bin/env python3
"""Granninha · publica uma versão SEM compilar na VPS (mesmo modelo do Mattilha e do Space).

O GitHub Actions monta as imagens (workflow "Imagens da Granninha", .github/workflows/imagens.yml), e cada commit só monta os apps cujos
arquivos mudaram. Este script acha a última imagem montada com sucesso do app pedido, troca a versão no Coolify (que só baixa a imagem e liga
o container), confere se subiu e, se NÃO subir, volta sozinho para a versão anterior.

  python3 scripts/infra/publicar.py servidor                 # última imagem do servidor montada a partir da main
  python3 scripts/infra/publicar.py admin --tag sha-abc1234  # uma imagem específica (rollback: a tag anterior)
  python3 scripts/infra/publicar.py painel --commit <sha>    # o commit exato (o job do painel tem que ter rodado nele)

Apps: servidor, admin, painel, site. Precisa de `gh` logado e COOLIFY_URL/COOLIFY_API_TOKEN (ambiente ou ~/.zshrc).

NUNCA religar nem redeployar os apps antigos (granna-mei-site, granna-mei-painel, granna-mei-admin, e o "granninha" do servidor, trocado
em 2026-12-05): estão parados e com git_branch inexistente de propósito. Ligar de novo recompilaria na VPS compartilhada, que travou inteira por
causa disso em 2026-11-28.

O servidor atende o WhatsApp: a troca de container deixa ele 10 a 30 segundos fora, e mensagem que chega nessa janela pode se perder (o
gateway não reenvia). Publicar o servidor só de madrugada ou com o Arthur sabendo.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO = "Arthurngp/granna-mei"
WORKFLOW = "imagens.yml"
APPS = {
    "servidor": {"nome": "granninha-servidor-imagem", "url": "https://api-grannamei.amplasoft.me/saude", "ok": (200,)},
    "admin": {"nome": "granninha-admin-imagem", "url": "https://granninha.com.br/admin/", "ok": (200,)},
    "painel": {"nome": "granninha-painel-imagem", "url": "https://granninha.com.br/painel/", "ok": (200,)},
    "site": {"nome": "granninha-site-imagem", "url": "https://granninha.com.br/", "ok": (200,)},
}


def credenciais():
    v = {k: os.environ.get(k) for k in ("COOLIFY_URL", "COOLIFY_API_TOKEN")}
    if not all(v.values()):
        try:
            for linha in open(os.path.expanduser("~/.zshrc"), encoding="utf-8", errors="ignore"):
                m = re.match(r"\s*export\s+(COOLIFY_URL|COOLIFY_API_TOKEN)=(.+)", linha)
                if m and not v[m.group(1)]:
                    v[m.group(1)] = m.group(2).strip().strip("\"'")
        except FileNotFoundError:
            pass
    if not all(v.values()):
        sys.exit("faltam COOLIFY_URL e COOLIFY_API_TOKEN (ambiente ou ~/.zshrc)")
    return v["COOLIFY_URL"].rstrip("/"), v["COOLIFY_API_TOKEN"]


COOLIFY, TOKEN = credenciais()


def api(metodo, caminho, corpo=None, timeout=120):
    req = urllib.request.Request(
        COOLIFY + "/api/v1" + caminho,
        method=metodo,
        data=(json.dumps(corpo).encode() if corpo is not None else None),
        headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json", "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            b = r.read().decode()
            return r.status, (json.loads(b) if b else None)
    except urllib.error.HTTPError as e:
        b = e.read().decode()
        try:
            return e.code, json.loads(b)
        except Exception:
            return e.code, b[:300]
    except OSError as e:  # URLError, timeout, conexão derrubada: sem isso vira traceback com a tag nova já gravada e sem rollback
        return 0, str(e)[:300]


def gh(*args):
    r = subprocess.run(["gh", *args], capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit("gh falhou: " + (r.stderr or r.stdout).strip()[:300])
    return r.stdout.strip()


def http(url):
    try:
        return urllib.request.urlopen(url, timeout=10).status
    except Exception as e:
        return getattr(e, "code", 0)


def uuid_do_app(nome):
    s, apps = api("GET", "/applications")
    if s == 0 or s >= 300:
        sys.exit("não consegui listar os apps no Coolify (%s)" % s)
    for a in apps:
        if a.get("name") == nome:
            if a.get("build_pack") != "dockerimage":
                sys.exit("o app %s não é do tipo Docker Image: não publico (recompilaria na VPS)" % nome)
            return a["uuid"]
    sys.exit("app %s não existe no Coolify" % nome)


def job_do_app(run_id, app):
    jobs = json.loads(gh("run", "view", str(run_id), "--repo", REPO, "--json", "jobs"))["jobs"]
    return next((j for j in jobs if j["name"] == app), None)


def imagem_mais_recente(app):
    """O commit mais recente da main em que o job deste app rodou e passou (commits que não mexem no app não montam a imagem dele)."""
    runs = json.loads(gh("run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--branch", "main", "--json", "databaseId,headSha,status,conclusion", "--limit", "30"))
    for r in runs:
        if r["status"] != "completed":
            j = job_do_app(r["databaseId"], app)
            if j and j.get("conclusion") not in ("skipped",):
                sys.exit("a imagem do %s no commit %s ainda está sendo montada: espere terminar e rode de novo" % (app, r["headSha"][:7]))
            continue
        j = job_do_app(r["databaseId"], app)
        if j and j.get("conclusion") == "success":
            return r["headSha"]
        if j and j.get("conclusion") == "failure":
            sys.exit("a última montagem do %s FALHOU (commit %s, execução %s): nada foi publicado" % (app, r["headSha"][:7], r["databaseId"]))
    sys.exit("não achei imagem do %s montada a partir da main nas últimas 30 execuções" % app)


def conferir_commit(app, commit):
    runs = json.loads(gh("run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--commit", commit, "--json", "databaseId,status", "--limit", "5"))
    for r in runs:
        j = job_do_app(r["databaseId"], app)
        if j and j.get("conclusion") == "success":
            return
    sys.exit("o commit %s não tem imagem do %s montada com sucesso (o job dele não rodou ou falhou)" % (commit[:7], app))


def trocar(uuid, app, tag):
    s, r = api("PATCH", "/applications/" + uuid, {"docker_registry_image_tag": tag})
    if s == 0 or s >= 300:
        return False, "não consegui gravar a tag (%s %s)" % (s, r)
    s, r = api("POST", "/deploy?uuid=%s&force=true" % uuid)  # a Coolify passou a exigir POST aqui (405 com GET, em 2026-12-05)
    if s == 0 or s >= 300 or not isinstance(r, dict) or not r.get("deployments"):
        return False, "o Coolify recusou o deploy (%s %s)" % (s, r)
    deploy = r["deployments"][0]["deployment_uuid"]
    # "app rodando e URL 200" NÃO prova nada: se a imagem nova falhar, o Coolify mantém o container ANTIGO. Vale o estado do deploy.
    t0 = time.time()
    estado = ""
    while time.time() - t0 < 600:
        estado = ((api("GET", "/deployments/" + deploy)[1] or {}).get("status")) or ""
        print("  %3ds deploy=%s url=%s" % (time.time() - t0, estado, http(APPS[app]["url"])), flush=True)
        if estado == "finished":
            break
        if estado in ("failed", "error") or estado.startswith("cancelled"):
            return False, "o deploy terminou como %s (a imagem não baixou ou o container não subiu)" % estado
        time.sleep(8)
    else:
        return False, "o deploy não terminou em 10 minutos (último estado: %s)" % estado
    for _ in range(12):
        if http(APPS[app]["url"]) in APPS[app]["ok"]:
            return True, "no ar"
        time.sleep(5)
    return False, "o deploy terminou, mas %s não responde como esperado" % APPS[app]["url"]


def main():
    args = sys.argv[1:]
    if not args or args[0] not in APPS:
        sys.exit(__doc__)
    app = args[0]
    uuid = uuid_do_app(APPS[app]["nome"])
    if "--tag" in args:
        tag = args[args.index("--tag") + 1]
    else:
        if "--commit" in args:
            commit = args[args.index("--commit") + 1]
            conferir_commit(app, commit)
        else:
            commit = imagem_mais_recente(app)
        tag = "sha-" + commit[:7]
    s, info = api("GET", "/applications/" + uuid)
    if s == 0 or s >= 300 or not isinstance(info, dict):
        sys.exit("não consegui ler o app no Coolify (%s): sem a versão atual não há para onde voltar" % s)
    atual = info.get("docker_registry_image_tag")
    if atual == tag:
        print("%s já está em %s: nada a fazer" % (app, tag))
        return
    print("%s: versão atual %s -> nova %s" % (app, atual, tag))
    ok, msg = trocar(uuid, app, tag)
    if ok:
        print("PUBLICADO: %s está em %s (%s)" % (app, tag, msg))
        return
    print("FALHOU (%s). Voltando para a versão anterior %s..." % (msg, atual))
    if atual and atual != tag:
        ok2, msg2 = trocar(uuid, app, atual)
        print("rollback: %s (%s)" % ("feito" if ok2 else "TAMBÉM FALHOU", msg2))
    sys.exit(1)


if __name__ == "__main__":
    main()
