"""Instala el agente de usuario en macOS y, opcionalmente, el backend local de impresión."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import secrets
import shutil
import subprocess
import sys
from urllib.parse import urlsplit

def launch(label,args,cwd,root):
    dest=Path.home()/"Library/LaunchAgents"/(label+".plist")
    dest.parent.mkdir(exist_ok=True)
    domain="gui/"+str(os.getuid())
    config={"Label":label,"ProgramArguments":list(map(str,args)),"RunAtLoad":True,"KeepAlive":True,
            "ThrottleInterval":15,"WorkingDirectory":str(cwd),"StandardOutPath":str(root/(label+".log")),
            "StandardErrorPath":str(root/(label+".errors.log")),"ProcessType":"Background","Umask":63}
    if dest.exists():
        with dest.open("rb") as f: old=plistlib.load(f)
        if old.get("WorkingDirectory")!=str(cwd):raise RuntimeError("Ya existe otro servicio con la misma etiqueta")
        subprocess.run(["/bin/launchctl","bootout",domain+"/"+label],capture_output=True)
    with dest.open("wb") as f:plistlib.dump(config,f)
    subprocess.run(["/bin/launchctl","bootstrap",domain,str(dest)],check=True)

def install():
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument("--local-backend",type=Path,help="Raíz de la compilación de sandbox")
    args.add_argument("--config",type=Path,help="JSON con origin, printer y token para el backend de sandbox")
    args.add_argument("--port",type=int,default=43877)
    opts=args.parse_args()
    if sys.platform!="darwin" or bool(opts.local_backend)==bool(opts.config):args.error("Selecciona --local-backend o --config en macOS")
    os.umask(0o077)
    config = json.loads(opts.config.read_text()) if opts.config else {}
    live = config.get("environment") == "PRODUCCION"
    web_qa = config.get("environment") == "SANDBOX" and config.get("channel") == "WEB"
    profile = "Print Web" if live else "Print Web Sandbox" if web_qa else "Print Sandbox"
    service = "com.pabloyluca.print-web" if live else "com.pabloyluca.print-web-sandbox" if web_qa else "com.pabloyluca.print-agent"
    root = Path.home() / "Library/Application Support/Pablo y Luca" / profile
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    src=Path(__file__).resolve().parent
    if opts.local_backend:
        project=opts.local_backend.resolve(); server=root/"backend";server.mkdir(exist_ok=True)
        if not (project/".next/BUILD_ID").is_file() or not any((project/".next/server/app/api/sandbox/print-agent").glob("route.*")):
            raise RuntimeError("Compila primero el backend con el receptor y la cola de sandbox.")
        for name in ("package.json","next.config.ts","tsconfig.json"):shutil.copyfile(project/name,server/name)
        for name in (".next","public","supabase/migrations"):
            (server/name).mkdir(parents=True,exist_ok=True)
            subprocess.run(["/usr/bin/rsync","-a","--exclude=cache/","--exclude=dev/",str(project/name)+"/",str(server/name)+"/"],check=True)
        shutil.copyfile(project/"supabase/seed.sql",server/"supabase/seed.sql")
        # Copy application dependencies only. APFS permits copy-on-write clones.
        mods=server/"node_modules"; source=(project/"node_modules").resolve()
        if not mods.exists():
            subprocess.run(["/bin/cp","-cR",str(source),str(mods)],check=True)
        else:
            subprocess.run(["/usr/bin/rsync","-a",str(source)+"/",str(mods)+"/"],check=True)
        env_path=root/"server.env"
        if not env_path.exists():
            key=lambda:secrets.token_urlsafe(40)
            token=key(); origin="http://127.0.0.1:"+str(opts.port)
            env={"APP_URL":origin,"COMMERCE_MODE":"sandbox",
                 "PRINT_AGENT_TOKEN":token,"CRON_SECRET":key(),"SANDBOX_SESSION_SECRET":key(),
                 "SANDBOX_OWNER_EMAIL":"sandbox-owner@pabloyluca.invalid","SANDBOX_OWNER_PASSWORD":key(),"MP_ENVIRONMENT":"","ENABLE_REAL_PAYMENTS":"false",
                 "PABLO_DATA_DIR":str(root/"postgres"),"PABLO_UPLOAD_DIR":str(root/"uploads")}
            env_path.write_text("".join(k+"="+json.dumps(v)+"\n" for k,v in env.items()))
            (root/"agent.json").write_text(json.dumps({"origin":origin,"printer":"Beeprt_BY_480BT","token":token}))
        port=urlsplit(json.loads((root/"agent.json").read_text())["origin"]).port
        if port!=opts.port:raise RuntimeError("El puerto solicitado difiere del sandbox instalado.")
        node=shutil.which("node")
        if not node:raise RuntimeError("Falta Node.js")
        launch("com.pabloyluca.kds-sandbox",[node,"--env-file="+str(env_path),server/"node_modules/next/dist/bin/next","start",
               "--hostname","127.0.0.1","--port",str(port)],server,root)
    else:
        shutil.copyfile(opts.config,root/"agent.json")
    shutil.copyfile(src/"agent.py",root/"agent.py")
    shutil.copyfile(src/"logo-termico.png",root/"logo-termico.png")
    subprocess.run(["/usr/bin/swiftc",str(src/"label.swift"),"-o",str(root/"render-label")],check=True)
    launch(service,[sys.executable,root/"agent.py",root],root,root)
    print("Agente instalado en "+str(root))
if __name__=="__main__":install()
