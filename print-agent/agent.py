"""Agente de etiquetas de Pablo & Luca. Una impresora CUPS por agente."""
import base64
import ctypes as ct
import fcntl
import json
import logging
import logging.handlers
import os
import re
import sqlite3
import ssl
import subprocess
import sys
import time
import uuid
from pathlib import Path
from urllib import request, parse

class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class CupsJob(ct.Structure):
    _fields_ = [("id", ct.c_int)] + [(name, ct.c_char_p) for name in ("dest","title","user","format")] + [
        (name, ct.c_int) for name in ("state","size","priority")] + [
        (name, ct.c_long) for name in ("completed","created","processing")]

def cups_jobs(printer):
    cups = ct.CDLL("/usr/lib/libcups.2.dylib")
    jobs = ct.POINTER(CupsJob)()
    cups.cupsGetJobs.argtypes = [ct.POINTER(ct.POINTER(CupsJob)), ct.c_char_p, ct.c_int, ct.c_int]
    count = cups.cupsGetJobs(ct.byref(jobs), printer.encode(), 1, -1)
    if count < 0:
        raise OSError("CUPS no disponible")
    try:
        return {(j.title or b"").decode(errors="replace"): (j.id, j.state) for j in jobs[:count]} if count else {}
    finally:
        if count: cups.cupsFreeJobs(count, jobs)

class Agent:
    def __init__(self, root):
        self.root = root
        self.config = json.loads((root/"agent.json").read_text())
        target = parse.urlsplit(self.config["origin"])
        if target.scheme != "https" and not (target.scheme == "http" and target.hostname in ("127.0.0.1","localhost","::1")):
            raise ValueError("El backend requiere HTTPS o loopback")
        if target.username or target.password or target.path not in ("","/") or target.query or target.fragment:
            raise ValueError("Origen inválido")
        self.live = self.config.get("environment", "SANDBOX") == "PRODUCCION"
        if self.live and target.scheme != "https":
            raise ValueError("Producción requiere HTTPS")
        self.url = self.config["origin"].rstrip("/") + ("/api/print-agent" if self.live else "/api/sandbox/print-agent")
        self.web_qa = self.config.get("channel") == "WEB" and not self.live
        self.printer = self.config["printer"]
        if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,124}", self.printer): raise ValueError("Cola inválida")
        handlers = [NoRedirect()]
        if self.live or self.web_qa:
            context = ssl.create_default_context()
            system_bundle = Path("/etc/ssl/cert.pem")
            if system_bundle.is_file():
                context.load_verify_locations(cafile=str(system_bundle))
            handlers.append(request.HTTPSHandler(context=context))
        self.http = request.build_opener(*handlers)
        self.db = sqlite3.connect(root/"queue.sqlite3", isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.execute("pragma journal_mode=wal")
        self.db.execute("pragma synchronous=FULL")
        self.db.execute("""create table if not exists jobs(id text primary key, payload text not null,
            phase text not null default 'new', cups_id integer, notified text, attempts integer not null default 0,
            retry_at integer not null default 0, error text)""")

    def api(self, **data):
        req=request.Request(self.url, data=json.dumps(data).encode(), headers={
            "Authorization":"Bearer "+self.config["token"],"Content-Type":"application/json"})
        with self.http.open(req, timeout=10) as response: return json.load(response)

    def set(self, key, phase, cups_id=None, error=None):
        self.db.execute("update jobs set phase=?,cups_id=coalesce(?,cups_id),error=?,retry_at=0,attempts=0 where id=?",
                        (phase,cups_id,error,key))

    def spool(self, job):
        key=job["id"]; phase=job["phase"]; title=("PL-WEB-" if self.live else "PL-SANDBOX-")+key
        found=cups_jobs(self.printer).get(title)
        if phase in ("new","holding","held"):
            remote=self.api(action="status", id=key)["job"]
            if not remote or remote["state"]=="cancelled":
                if found and found[1]==4: self.command("/usr/bin/cancel",self.printer+"-"+str(found[0]))
                self.set(key,"cancelled"); return
        if phase=="new":
            data_path=self.root/"spool"/(key+".json"); pdf_path=data_path.with_suffix(".pdf")
            payload = json.loads(job["payload"])
            studio = payload["channel"] == "LABEL STUDIO"
            if studio:
                # El servidor compuso el mismo PDF que descarga el POS.
                pdf = base64.b64decode(payload["pdf"], validate=True)
                if not pdf.startswith(b"%PDF-") or len(pdf) > 512_000:
                    raise ValueError("PDF de etiqueta inválido")
                pdf_path.write_bytes(pdf)
            else:
                data_path.write_text(job["payload"])
                self.command(str(self.root/"render-label"),str(data_path),str(self.root/"logo-termico.png"),str(pdf_path))
            # No job can print before its CUPS identifier is durable.
            self.set(key,"holding")
            result=self.command("/usr/bin/lp","-d",self.printer,"-H","hold","-o","PageSize=w288h432","-o","Resolution=203dpi",
                                "-o","job-sheets=none,none","-t",title,str(pdf_path))
            match=re.search(re.escape(self.printer)+r"-(\d+)",result)
            if match: self.set(key,"held",int(match[1]))
            return
        if phase=="holding" and found:
            self.set(key,"held",found[0]); return
        if not found:
            self.set(key,"attention",error="CUPS no conserva un comprobante. Verificar antes de reimprimir.");return
        number,state=found
        if job["cups_id"] and number!=job["cups_id"]:
            self.set(key,"attention",error="Cambió el identificador de CUPS.");return
        if state==9: self.set(key,"completed",number);return
        if state in (7,8): self.set(key,"attention",number,"Trabajo cancelado o abortado por CUPS.");return
        if phase=="held" and state==4:
            self.command("/usr/bin/lp","-i",self.printer+"-"+str(number),"-H","resume")
        if phase!="submitted": self.set(key,"submitted",number)

    @staticmethod
    def command(*args):
        result=subprocess.run(args,timeout=25,capture_output=True,text=True,env={**os.environ,"LC_ALL":"C"})
        if result.returncode: raise RuntimeError((result.stderr or result.stdout or "Error de impresión").strip()[:220])
        return result.stdout

    def cycle(self):
        job=self.api(action="claim",labelStudio=True)["job"]
        if job:
            if job["payload"]["environment"] != ("PRODUCCION" if self.live else "SANDBOX"):
                raise ValueError("Trabajo de otro entorno")
            if (self.live or self.web_qa) and job["payload"]["channel"] not in ("PEDIDO DIRECTO / WEB", "VENTA DIRECTA", "LABEL STUDIO", "UBER EATS", "RAPPI", "DIDI FOOD"):
                raise ValueError("El agente web recibió un trabajo de otro canal")
            key=str(uuid.UUID(job["id"]))
            self.db.execute("insert or ignore into jobs(id,payload) values(?,?)",(key,json.dumps(job["payload"])))
        rows=self.db.execute("""select * from jobs where retry_at<=? and (phase in ('new','holding','held','submitted')
                   or (phase in ('completed','attention') and notified is not phase)) order by rowid limit 200""",(time.time(),)).fetchall()
        for row in rows:
            try:
                if row["phase"] in ("submitted","completed","attention") and row["phase"]!=row["notified"]:
                    self.api(action="report",id=row["id"],state=row["phase"],cupsId=row["cups_id"],error=row["error"] or "")
                    self.db.execute("update jobs set notified=? where id=?",(row["phase"],row["id"]))
                if row["phase"] not in ("completed","attention"): self.spool(row)
            except Exception as exc:
                delay=min(300,2**min(row["attempts"]+1,8))
                self.db.execute("update jobs set attempts=attempts+1,error=?,retry_at=? where id=?",
                    (str(exc)[:220],time.time()+delay,row["id"]))
                logging.warning("Trabajo %s, reintento en %ss: %s",row["id"],delay,exc)
        return bool(job or rows)

def main():
    os.umask(0o077)
    root=Path(sys.argv[1]).resolve()
    (root/"spool").mkdir(exist_ok=True)
    lock=(root/"agent.lock").open("a");fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    log=logging.handlers.RotatingFileHandler(root/"agent.log",maxBytes=500000,backupCount=3)
    logging.basicConfig(level=logging.INFO,handlers=[log],format="%(asctime)s %(levelname)s %(message)s")
    agent=Agent(root);failures=0
    while True:
        try:
            busy=agent.cycle();failures=0
        except Exception as exc:
            busy=False
            failures+=1;logging.warning("Conexión con backend: %s",exc)
        delay = 30 if agent.web_qa and not busy else 3
        time.sleep(min(120,delay*(2**min(failures,5))))
if __name__=="__main__": main()
